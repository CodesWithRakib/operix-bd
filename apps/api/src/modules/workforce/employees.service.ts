import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  INVITATION_TTL_HOURS,
  NOTIFICATIONS_QUEUE,
  REDIS_REVOKED_SESSION_PREFIX,
} from '@operix/config';
import type {
  CreateEmployeeDto,
  CreateEmployeeResponseDto,
  EmployeeClientAssignmentDto,
  EmployeeDto,
  EmployeesQueryDto,
  EmploymentStatus,
  OffboardingImpactDto,
  PutEmployeeClientAssignmentsDto,
  TenantDirectoryOptionDto,
  UpdateEmployeeDto,
  UpdateEmployeeResultDto,
  UserStatus,
} from '@operix/contracts';
import { and, asc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  conversations,
  employees,
  refreshTokens,
  roles,
  securityEvents,
  staffClientAssignments,
  tasks,
  teamMembers,
  teams,
  tenants,
  userInvitations,
  userRoles,
  users,
  userSessions,
  verificationTasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Optional() @Inject(RealtimeEmitterService) private readonly realtimeEmitter?: RealtimeEmitterService,
  ) {}

  async listTenantOptions(): Promise<TenantDirectoryOptionDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx
        .select({
          id: tenants.id,
          name: tenants.name,
          slug: tenants.slug,
          status: tenants.status,
        })
        .from(tenants)
        .orderBy(asc(tenants.name))
        .limit(200);
      return rows;
    });
  }

  async listEmployees(
    principal: AuthenticatedPrincipal,
    query: EmployeesQueryDto,
  ): Promise<PaginatedResult<EmployeeDto>> {
    const offset = (query.page - 1) * query.limit;
    const permScope = principal.effectivePermissions.get('workforce.employees.read');

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      if (query.employmentStatus) {
        filters.push(eq(employees.employmentStatus, query.employmentStatus));
      }
      if (query.department?.trim()) {
        filters.push(ilike(employees.department, `%${query.department.trim()}%`));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(users.fullName, pattern),
            ilike(users.email, pattern),
            ilike(employees.employeeCode, pattern),
            ilike(employees.jobTitle, pattern),
          ),
        );
      }

      if (permScope === 'OWN') {
        filters.push(eq(employees.userId, principal.userId));
      } else if (permScope === 'TEAM') {
        const callerTeams = await tx
          .select({ teamId: teamMembers.teamId })
          .from(teamMembers)
          .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
          .where(eq(employees.userId, principal.userId));
        const teamIds = callerTeams.map((t) => t.teamId);
        if (teamIds.length > 0) {
          const teamMateRows = await tx
            .select({ employeeId: teamMembers.employeeId })
            .from(teamMembers)
            .where(inArray(teamMembers.teamId, teamIds));
          const teammateIds = Array.from(new Set(teamMateRows.map((m) => m.employeeId)));
          if (teammateIds.length > 0) {
            filters.push(or(inArray(employees.id, teammateIds), eq(employees.userId, principal.userId)));
          } else {
            filters.push(eq(employees.userId, principal.userId));
          }
        } else {
          filters.push(eq(employees.userId, principal.userId));
        }
      }

      if (query.teamId) {
        const members = await tx
          .select({ employeeId: teamMembers.employeeId })
          .from(teamMembers)
          .where(eq(teamMembers.teamId, query.teamId));
        const memberIds = members.map((m) => m.employeeId);
        if (memberIds.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 1,
          });
        }
        filters.push(inArray(employees.id, memberIds));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          employeeCode: employees.employeeCode,
          fullName: users.fullName,
          department: employees.department,
          jobTitle: employees.jobTitle,
          employmentStatus: employees.employmentStatus,
          joinedOn: employees.joinedOn,
        },
        query.sortBy,
        query.sortOrder,
        asc(employees.employeeCode),
      );

      const rows = await tx
        .select({
          emp: employees,
          user: {
            email: users.email,
            fullName: users.fullName,
            phone: users.phone,
            status: users.status,
          },
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateEmployeeDtos(tx, rows);

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async getEmployeeById(employeeId: string): Promise<EmployeeDto> {
    const dto = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({
          emp: employees,
          user: {
            email: users.email,
            fullName: users.fullName,
            phone: users.phone,
            status: users.status,
          },
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(employees.id, employeeId))
        .limit(1);

      if (!row) return null;
      const [hydrated] = await this.hydrateEmployeeDtos(tx, [row]);
      return hydrated ?? null;
    });

    if (!dto) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Employee record not found.');
    }
    return dto;
  }

  async createEmployee(input: {
    principal: AuthenticatedPrincipal;
    dto: CreateEmployeeDto;
    ipAddress: string | null;
  }): Promise<CreateEmployeeResponseDto> {
    const emailLower = input.dto.email.trim().toLowerCase();
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000);
    const placeholderPasswordHash = `INVITED:${randomBytes(32).toString('hex')}`;

    const created = await this.tenantDb.withSystemBypass(async (tx) => {
      const [existingUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailLower}`)
        .limit(1);
      if (existingUser) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `An account with email ${emailLower} already exists.`,
        );
      }

      const [existingCode] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(sql`LOWER(${employees.employeeCode}) = ${input.dto.employeeCode.trim().toLowerCase()}`)
        .limit(1);
      if (existingCode) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Employee code ${input.dto.employeeCode} is already registered.`,
        );
      }

      const [roleRow] = await tx
        .select({ id: roles.id, roleCategory: roles.roleCategory })
        .from(roles)
        .where(and(eq(roles.code, input.dto.roleCode), isNull(roles.tenantId)))
        .limit(1);
      if (!roleRow || roleRow.roleCategory !== 'PLATFORM') {
        throw new DomainException('VALIDATION_ERROR', 'Invalid platform staff role code.');
      }

      if (input.dto.managerUserId) {
        const [manager] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, input.dto.managerUserId))
          .limit(1);
        if (!manager) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Manager user not found.');
        }
      }

      const [newUser] = await tx
        .insert(users)
        .values({
          email: emailLower,
          fullName: input.dto.fullName.trim(),
          phone: input.dto.phone ?? null,
          passwordHash: placeholderPasswordHash,
          status: 'INVITED',
          isPlatformStaff: true,
        })
        .returning({ id: users.id });

      if (!newUser) {
        throw new Error('Failed to create invited staff user');
      }

      await tx.insert(userRoles).values({
        userId: newUser.id,
        roleId: roleRow.id,
        tenantId: null,
        assignedBy: input.principal.userId,
      });

      const [newEmp] = await tx
        .insert(employees)
        .values({
          userId: newUser.id,
          employeeCode: input.dto.employeeCode.trim(),
          department: input.dto.department.trim(),
          jobTitle: input.dto.jobTitle.trim(),
          managerUserId: input.dto.managerUserId ?? null,
          employmentStatus: 'ACTIVE',
          joinedOn: input.dto.joinedOn,
        })
        .returning({ id: employees.id });

      if (!newEmp) {
        throw new Error('Failed to create employee profile');
      }

      const [inviteRow] = await tx
        .insert(userInvitations)
        .values({
          tenantId: null,
          email: emailLower,
          roleId: roleRow.id,
          invitationType: 'STAFF',
          tokenHash,
          invitedBy: input.principal.userId,
          expiresAt,
        })
        .returning({ id: userInvitations.id });

      if (!inviteRow) {
        throw new Error('Failed to create staff invitation record');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.employee_created',
        entityType: 'employee',
        entityId: newEmp.id,
        afterData: {
          employeeCode: input.dto.employeeCode,
          email: emailLower,
          department: input.dto.department,
          jobTitle: input.dto.jobTitle,
          roleCode: input.dto.roleCode,
        },
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: null,
        aggregateType: 'employee',
        aggregateId: newEmp.id,
        eventName: 'workforce.employee_invited',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          employeeId: newEmp.id,
          userId: newUser.id,
          email: emailLower,
          fullName: input.dto.fullName.trim(),
          invitationId: inviteRow.id,
        },
      });

      return { employeeId: newEmp.id, invitationId: inviteRow.id, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(created.outboxId);
    const employee = await this.getEmployeeById(created.employeeId);

    return {
      employee,
      invitationId: created.invitationId,
      invitationToken: this.envService.env.NODE_ENV === 'production' ? null : rawToken,
    };
  }

  async updateEmployee(input: {
    principal: AuthenticatedPrincipal;
    employeeId: string;
    dto: UpdateEmployeeDto;
    ipAddress: string | null;
  }): Promise<UpdateEmployeeResultDto> {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);

    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const [emp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.id, input.employeeId))
        .limit(1);

      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Employee record not found.');
      }

      const nextStatus = input.dto.employmentStatus;
      if (
        emp.userId === input.principal.userId &&
        (nextStatus === 'SUSPENDED' || nextStatus === 'TERMINATED')
      ) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Staff administrators cannot suspend or terminate their own account.',
        );
      }

      if (emp.employmentStatus === 'TERMINATED' && nextStatus && nextStatus !== 'TERMINATED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Terminated employee profiles cannot be reactivated in place.',
        );
      }

      const terminatedOn =
        nextStatus === 'TERMINATED'
          ? input.dto.terminatedOn ?? emp.terminatedOn ?? todayIso
          : input.dto.terminatedOn !== undefined
            ? input.dto.terminatedOn
            : emp.terminatedOn;

      await tx
        .update(employees)
        .set({
          department: input.dto.department?.trim() ?? emp.department,
          jobTitle: input.dto.jobTitle?.trim() ?? emp.jobTitle,
          managerUserId:
            input.dto.managerUserId !== undefined ? input.dto.managerUserId : emp.managerUserId,
          employmentStatus: nextStatus ?? emp.employmentStatus,
          terminatedOn,
          updatedAt: now,
        })
        .where(eq(employees.id, emp.id));

      const killedSessionIds: string[] = [];
      let impact: OffboardingImpactDto = {
        sessionsRevokedCount: 0,
        openConversationsCount: 0,
        openTasksCount: 0,
        openVerificationCount: 0,
        openConversations: [],
        openTasks: [],
        openVerifications: [],
      };

      const isOffboarding = nextStatus === 'SUSPENDED' || nextStatus === 'TERMINATED';
      if (isOffboarding) {
        await tx
          .update(users)
          .set({
            status: nextStatus,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: now,
          })
          .where(eq(users.id, emp.userId));

        const revokedSessions = await tx
          .update(userSessions)
          .set({
            revokedAt: now,
            revokedReason: `WORKFORCE_${nextStatus}`,
          })
          .where(and(eq(userSessions.userId, emp.userId), isNull(userSessions.revokedAt)))
          .returning({ id: userSessions.id });

        for (const s of revokedSessions) {
          killedSessionIds.push(s.id);
        }

        if (killedSessionIds.length > 0) {
          await tx
            .update(refreshTokens)
            .set({ revokedAt: now })
            .where(inArray(refreshTokens.sessionId, killedSessionIds));
        }

        await tx
          .update(staffClientAssignments)
          .set({ isActive: false, updatedAt: now })
          .where(and(eq(staffClientAssignments.userId, emp.userId), eq(staffClientAssignments.isActive, true)));

        const [openConvs, openTasksRows, openVerifs] = await Promise.all([
          tx
            .select({
              id: conversations.id,
              tenantId: conversations.tenantId,
              label: conversations.externalThreadId,
              status: conversations.status,
            })
            .from(conversations)
            .where(
              and(
                eq(conversations.assignedUserId, emp.userId),
                inArray(conversations.status, ['OPEN', 'PENDING']),
              ),
            )
            .limit(100),
          tx
            .select({
              id: tasks.id,
              tenantId: tasks.tenantId,
              label: tasks.title,
              status: tasks.status,
            })
            .from(tasks)
            .where(
              and(
                eq(tasks.assignedUserId, emp.userId),
                inArray(tasks.status, ['OPEN', 'IN_PROGRESS', 'BLOCKED']),
              ),
            )
            .limit(100),
          tx
            .select({
              id: verificationTasks.id,
              tenantId: verificationTasks.tenantId,
              status: verificationTasks.status,
            })
            .from(verificationTasks)
            .where(
              and(
                eq(verificationTasks.assignedUserId, emp.userId),
                inArray(verificationTasks.status, [
                  'PENDING',
                  'IN_PROGRESS',
                  'CALLBACK_SCHEDULED',
                  'ESCALATED',
                ]),
              ),
            )
            .limit(100),
        ]);

        impact = {
          sessionsRevokedCount: killedSessionIds.length,
          openConversationsCount: openConvs.length,
          openTasksCount: openTasksRows.length,
          openVerificationCount: openVerifs.length,
          openConversations: openConvs.map((c) => ({
            id: c.id,
            tenantId: c.tenantId,
            label: `Conversation ${c.label}`,
            status: c.status,
          })),
          openTasks: openTasksRows.map((t) => ({
            id: t.id,
            tenantId: t.tenantId,
            label: t.label,
            status: t.status,
          })),
          openVerifications: openVerifs.map((v) => ({
            id: v.id,
            tenantId: v.tenantId,
            label: `COD Verification ${v.id.slice(0, 8)}`,
            status: v.status,
          })),
        };

        await tx.insert(securityEvents).values({
          tenantId: null,
          userId: emp.userId,
          eventType: `WORKFORCE_EMPLOYEE_${nextStatus}`,
          severity: nextStatus === 'TERMINATED' ? 'HIGH' : 'MEDIUM',
          ipAddress: input.ipAddress,
          details: {
            employeeId: emp.id,
            sessionsRevokedCount: killedSessionIds.length,
            openTasksCount: openTasksRows.length,
            openConversationsCount: openConvs.length,
            openVerificationCount: openVerifs.length,
          },
        });
      } else if (nextStatus === 'ACTIVE' && emp.employmentStatus === 'SUSPENDED') {
        await tx
          .update(users)
          .set({ status: 'ACTIVE', updatedAt: now })
          .where(eq(users.id, emp.userId));
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action:
          nextStatus === 'TERMINATED'
            ? 'workforce.employee_terminated'
            : 'workforce.employee_updated',
        entityType: 'employee',
        entityId: emp.id,
        beforeData: {
          department: emp.department,
          jobTitle: emp.jobTitle,
          employmentStatus: emp.employmentStatus,
        },
        afterData: {
          department: input.dto.department ?? emp.department,
          jobTitle: input.dto.jobTitle ?? emp.jobTitle,
          employmentStatus: nextStatus ?? emp.employmentStatus,
          sessionsRevokedCount: impact.sessionsRevokedCount,
          openTasksCount: impact.openTasksCount,
        },
        ipAddress: input.ipAddress,
      });

      return { killedSessionIds, impact };
    });

    if (outcome.killedSessionIds.length > 0 && (await this.redisService.ensureConnected())) {
      for (const sid of outcome.killedSessionIds) {
        await this.redisService.client.set(
          `${REDIS_REVOKED_SESSION_PREFIX}${sid}`,
          '1',
          'EX',
          ACCESS_TOKEN_TTL_SECONDS,
        );
      }
    }

    const employee = await this.getEmployeeById(input.employeeId);
    return { employee, openTasksToReassign: outcome.impact };
  }

  async listEmployeeClientAssignments(employeeId: string): Promise<EmployeeClientAssignmentDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const [emp] = await tx
        .select({ id: employees.id, userId: employees.userId })
        .from(employees)
        .where(eq(employees.id, employeeId))
        .limit(1);
      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Employee record not found.');
      }

      const rows = await tx
        .select({
          id: staffClientAssignments.id,
          userId: staffClientAssignments.userId,
          tenantId: staffClientAssignments.tenantId,
          tenantName: tenants.name,
          tenantSlug: tenants.slug,
          assignmentRole: staffClientAssignments.assignmentRole,
          isActive: staffClientAssignments.isActive,
          startsAt: staffClientAssignments.startsAt,
          endsAt: staffClientAssignments.endsAt,
        })
        .from(staffClientAssignments)
        .innerJoin(tenants, eq(tenants.id, staffClientAssignments.tenantId))
        .where(
          and(
            eq(staffClientAssignments.userId, emp.userId),
            eq(staffClientAssignments.isActive, true),
          ),
        )
        .orderBy(asc(tenants.name));

      return rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        tenantId: r.tenantId,
        tenantName: r.tenantName,
        tenantSlug: r.tenantSlug,
        assignmentRole: r.assignmentRole,
        isActive: r.isActive,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt ? r.endsAt.toISOString() : null,
      }));
    });
  }

  async putEmployeeClientAssignments(input: {
    principal: AuthenticatedPrincipal;
    employeeId: string;
    dto: PutEmployeeClientAssignmentsDto;
    ipAddress: string | null;
  }): Promise<EmployeeClientAssignmentDto[]> {
    const now = new Date();
    let affectedUserId: string | null = null;

    await this.tenantDb.withSystemBypass(async (tx) => {
      const [emp] = await tx
        .select({
          id: employees.id,
          userId: employees.userId,
          employmentStatus: employees.employmentStatus,
        })
        .from(employees)
        .where(eq(employees.id, input.employeeId))
        .limit(1);
      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Employee record not found.');
      }
      affectedUserId = emp.userId;
      if (emp.employmentStatus === 'TERMINATED' || emp.employmentStatus === 'SUSPENDED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Cannot assign client workspaces to suspended or terminated employees.',
        );
      }

      if (input.dto.assignments.length > 0) {
        const tenantIds = Array.from(new Set(input.dto.assignments.map((a) => a.tenantId)));
        const validTenants = await tx
          .select({ id: tenants.id, status: tenants.status })
          .from(tenants)
          .where(inArray(tenants.id, tenantIds));

        if (
          validTenants.length !== tenantIds.length ||
          validTenants.some((t) => t.status === 'OFFBOARDED')
        ) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'All assigned client organizations must exist and not be OFFBOARDED.',
          );
        }
      }

      await tx
        .update(staffClientAssignments)
        .set({ isActive: false, updatedAt: now })
        .where(eq(staffClientAssignments.userId, emp.userId));

      for (const a of input.dto.assignments) {
        await tx.insert(staffClientAssignments).values({
          userId: emp.userId,
          tenantId: a.tenantId,
          assignmentRole: a.assignmentRole,
          isActive: true,
          startsAt: a.startsAt ? new Date(a.startsAt) : now,
          endsAt: a.endsAt ? new Date(a.endsAt) : null,
          assignedBy: input.principal.userId,
        });
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.assignments_updated',
        entityType: 'employee',
        entityId: emp.id,
        afterData: {
          userId: emp.userId,
          assignments: input.dto.assignments.map((a) => ({
            tenantId: a.tenantId,
            assignmentRole: a.assignmentRole,
            endsAt: a.endsAt ?? null,
          })),
        },
        ipAddress: input.ipAddress,
      });
    });

    if (affectedUserId) {
      await this.realtimeEmitter?.emitRbacUpdated([affectedUserId], {
        reason: 'STAFF_ASSIGNMENTS_UPDATED',
        affectedUserId,
        tenantId: null,
        updatedAt: new Date().toISOString(),
      });
    }

    return this.listEmployeeClientAssignments(input.employeeId);
  }

  private async hydrateEmployeeDtos(
    tx: OperixTx,
    rows: Array<{
      emp: typeof employees.$inferSelect;
      user: {
        email: string;
        fullName: string;
        phone: string | null;
        status: UserStatus;
      };
    }>,
  ): Promise<EmployeeDto[]> {
    if (rows.length === 0) return [];
    const userIds = rows.map((r) => r.emp.userId);
    const empIds = rows.map((r) => r.emp.id);

    const [roleRows, teamRows, assignRows] = await Promise.all([
      tx
        .select({ userId: userRoles.userId, code: roles.code })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(inArray(userRoles.userId, userIds)),
      tx
        .select({
          employeeId: teamMembers.employeeId,
          teamId: teams.id,
          teamName: teams.name,
        })
        .from(teamMembers)
        .innerJoin(teams, eq(teams.id, teamMembers.teamId))
        .where(inArray(teamMembers.employeeId, empIds)),
      tx
        .select({
          userId: staffClientAssignments.userId,
          tenantId: staffClientAssignments.tenantId,
        })
        .from(staffClientAssignments)
        .where(
          and(
            inArray(staffClientAssignments.userId, userIds),
            eq(staffClientAssignments.isActive, true),
          ),
        ),
    ]);

    const rolesMap = new Map<string, Set<string>>();
    for (const r of roleRows) {
      const set = rolesMap.get(r.userId) ?? new Set<string>();
      set.add(r.code);
      rolesMap.set(r.userId, set);
    }

    const teamsMap = new Map<string, Array<{ teamId: string; teamName: string }>>();
    for (const t of teamRows) {
      const list = teamsMap.get(t.employeeId) ?? [];
      list.push({ teamId: t.teamId, teamName: t.teamName });
      teamsMap.set(t.employeeId, list);
    }

    const tenantCountMap = new Map<string, Set<string>>();
    for (const a of assignRows) {
      const set = tenantCountMap.get(a.userId) ?? new Set<string>();
      set.add(a.tenantId);
      tenantCountMap.set(a.userId, set);
    }

    return rows.map((r) => ({
      id: r.emp.id,
      userId: r.emp.userId,
      email: r.user.email,
      fullName: r.user.fullName,
      phone: r.user.phone,
      userStatus: r.user.status,
      employeeCode: r.emp.employeeCode,
      department: r.emp.department,
      jobTitle: r.emp.jobTitle,
      managerUserId: r.emp.managerUserId,
      employmentStatus: r.emp.employmentStatus as EmploymentStatus,
      joinedOn: r.emp.joinedOn,
      terminatedOn: r.emp.terminatedOn,
      roles: Array.from(rolesMap.get(r.emp.userId) ?? []),
      teams: teamsMap.get(r.emp.id) ?? [],
      assignedTenantCount: (tenantCountMap.get(r.emp.userId) ?? new Set()).size,
      createdAt: r.emp.createdAt.toISOString(),
      updatedAt: r.emp.updatedAt.toISOString(),
    }));
  }
}
