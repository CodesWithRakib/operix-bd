import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateTeamDto,
  EmploymentStatus,
  PutTeamMembersDto,
  TeamDetailDto,
  TeamsQueryDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  employees,
  teamClientAssignments,
  teamMembers,
  teams,
  tenants,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class TeamsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listTeams(query: TeamsQueryDto): Promise<PaginatedResult<TeamDetailDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.activeOnly) {
        filters.push(eq(teams.isActive, true));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(ilike(teams.name, pattern));
      }
      const cond = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(teams)
        .where(cond);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          name: teams.name,
          isActive: teams.isActive,
          createdAt: teams.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        asc(teams.name),
      );

      const teamRows = await tx
        .select()
        .from(teams)
        .where(cond)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateTeams(tx, teamRows);
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async getTeamById(teamId: string): Promise<TeamDetailDto> {
    const detail = await this.tenantDb.withPlatformScope(async (tx) => {
      const [row] = await tx.select().from(teams).where(eq(teams.id, teamId)).limit(1);
      if (!row) return null;
      const [hydrated] = await this.hydrateTeams(tx, [row]);
      return hydrated ?? null;
    });

    if (!detail) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Team not found.');
    }
    return detail;
  }

  async createTeam(input: {
    principal: AuthenticatedPrincipal;
    dto: CreateTeamDto;
    ipAddress: string | null;
  }): Promise<TeamDetailDto> {
    const teamId = await this.tenantDb.withPlatformScope(async (tx) => {
      const nameLower = input.dto.name.trim().toLowerCase();
      const [dup] = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(sql`lower(${teams.name}) = ${nameLower}`)
        .limit(1);
      if (dup) {
        throw new DomainException('DUPLICATE_RESOURCE', `Team "${input.dto.name}" already exists.`);
      }

      if (input.dto.leadUserId) {
        const [lead] = await tx
          .select({ id: users.id, isPlatformStaff: users.isPlatformStaff, status: users.status })
          .from(users)
          .where(eq(users.id, input.dto.leadUserId))
          .limit(1);
        if (!lead || !lead.isPlatformStaff || lead.status !== 'ACTIVE') {
          throw new DomainException('VALIDATION_ERROR', 'Team lead must be an active platform staff user.');
        }
      }

      const [created] = await tx
        .insert(teams)
        .values({
          name: input.dto.name.trim(),
          leadUserId: input.dto.leadUserId ?? null,
          isActive: input.dto.isActive,
        })
        .returning({ id: teams.id });

      if (!created) {
        throw new Error('Failed to create team');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.team_saved',
        entityType: 'team',
        entityId: created.id,
        afterData: { name: input.dto.name.trim(), leadUserId: input.dto.leadUserId ?? null },
        ipAddress: input.ipAddress,
      });

      return created.id;
    });

    return this.getTeamById(teamId);
  }

  async putTeamMembers(input: {
    principal: AuthenticatedPrincipal;
    teamId: string;
    dto: PutTeamMembersDto;
    ipAddress: string | null;
  }): Promise<TeamDetailDto> {
    const now = new Date();

    await this.tenantDb.withPlatformScope(async (tx) => {
      const [existing] = await tx
        .select()
        .from(teams)
        .where(eq(teams.id, input.teamId))
        .limit(1);
      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Team not found.');
      }

      if (input.dto.name !== undefined) {
        const lower = input.dto.name.trim().toLowerCase();
        const [dup] = await tx
          .select({ id: teams.id })
          .from(teams)
          .where(and(sql`lower(${teams.name}) = ${lower}`, sql`${teams.id} <> ${input.teamId}`))
          .limit(1);
        if (dup) {
          throw new DomainException('DUPLICATE_RESOURCE', `Team "${input.dto.name}" already exists.`);
        }
      }

      const empIds = Array.from(new Set(input.dto.employeeIds));
      if (empIds.length > 0) {
        const validEmps = await tx
          .select({ id: employees.id })
          .from(employees)
          .where(inArray(employees.id, empIds));
        if (validEmps.length !== empIds.length) {
          throw new DomainException('VALIDATION_ERROR', 'One or more employee IDs do not exist.');
        }
      }

      const tenantIds = Array.from(new Set(input.dto.tenantIds));
      if (tenantIds.length > 0) {
        const validTenants = await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(inArray(tenants.id, tenantIds));
        if (validTenants.length !== tenantIds.length) {
          throw new DomainException('VALIDATION_ERROR', 'One or more tenant IDs do not exist.');
        }
      }

      await tx
        .update(teams)
        .set({
          name: input.dto.name?.trim() ?? existing.name,
          leadUserId:
            input.dto.leadUserId !== undefined ? input.dto.leadUserId : existing.leadUserId,
          isActive: input.dto.isActive !== undefined ? input.dto.isActive : existing.isActive,
          updatedAt: now,
        })
        .where(eq(teams.id, input.teamId));

      await tx.delete(teamMembers).where(eq(teamMembers.teamId, input.teamId));
      if (empIds.length > 0) {
        await tx
          .insert(teamMembers)
          .values(empIds.map((employeeId) => ({ teamId: input.teamId, employeeId })));
      }

      await tx.delete(teamClientAssignments).where(eq(teamClientAssignments.teamId, input.teamId));
      if (tenantIds.length > 0) {
        await tx.insert(teamClientAssignments).values(
          tenantIds.map((tenantId) => ({
            teamId: input.teamId,
            tenantId,
            isActive: true,
            assignedBy: input.principal.userId,
          })),
        );
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.team_saved',
        entityType: 'team',
        entityId: input.teamId,
        afterData: {
          employeeIds: empIds,
          tenantIds,
          isActive: input.dto.isActive ?? existing.isActive,
        },
        ipAddress: input.ipAddress,
      });
    });

    return this.getTeamById(input.teamId);
  }

  private async hydrateTeams(
    tx: OperixTx,
    teamRows: Array<typeof teams.$inferSelect>,
  ): Promise<TeamDetailDto[]> {
    if (teamRows.length === 0) return [];
    const teamIds = teamRows.map((t) => t.id);
    const leadUserIds = Array.from(
      new Set(teamRows.map((t) => t.leadUserId).filter((v): v is string => Boolean(v))),
    );

    const [leadUsers, memberRows, clientRows] = await Promise.all([
      leadUserIds.length > 0
        ? tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, leadUserIds))
        : Promise.resolve([]),
      tx
        .select({
          teamId: teamMembers.teamId,
          employeeId: employees.id,
          userId: employees.userId,
          employeeCode: employees.employeeCode,
          fullName: users.fullName,
          jobTitle: employees.jobTitle,
          employmentStatus: employees.employmentStatus,
        })
        .from(teamMembers)
        .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(inArray(teamMembers.teamId, teamIds))
        .orderBy(asc(users.fullName)),
      tx
        .select({
          teamId: teamClientAssignments.teamId,
          tenantId: tenants.id,
          tenantName: tenants.name,
          tenantSlug: tenants.slug,
          isActive: teamClientAssignments.isActive,
        })
        .from(teamClientAssignments)
        .innerJoin(tenants, eq(tenants.id, teamClientAssignments.tenantId))
        .where(inArray(teamClientAssignments.teamId, teamIds))
        .orderBy(desc(teamClientAssignments.isActive), asc(tenants.name)),
    ]);

    const leadNameMap = new Map(leadUsers.map((u) => [u.id, u.fullName]));
    const membersMap = new Map<string, TeamDetailDto['members']>();
    for (const m of memberRows) {
      const list = membersMap.get(m.teamId) ?? [];
      list.push({
        employeeId: m.employeeId,
        userId: m.userId,
        employeeCode: m.employeeCode,
        fullName: m.fullName,
        jobTitle: m.jobTitle,
        employmentStatus: m.employmentStatus as EmploymentStatus,
      });
      membersMap.set(m.teamId, list);
    }

    const clientsMap = new Map<string, TeamDetailDto['assignedTenants']>();
    for (const c of clientRows) {
      const list = clientsMap.get(c.teamId) ?? [];
      list.push({
        tenantId: c.tenantId,
        tenantName: c.tenantName,
        tenantSlug: c.tenantSlug,
        isActive: c.isActive,
      });
      clientsMap.set(c.teamId, list);
    }

    return teamRows.map((t) => ({
      id: t.id,
      name: t.name,
      leadUserId: t.leadUserId,
      leadName: t.leadUserId ? (leadNameMap.get(t.leadUserId) ?? null) : null,
      isActive: t.isActive,
      members: membersMap.get(t.id) ?? [],
      assignedTenants: clientsMap.get(t.id) ?? [],
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }
}
