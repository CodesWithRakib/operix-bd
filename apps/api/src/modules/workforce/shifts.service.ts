import { Inject, Injectable } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE } from '@operix/config';
import {
  hasShiftLeaveConflict,
  type CreateShiftDto,
  type ShiftDto,
  type ShiftHandoverDto,
  type ShiftHandoverResultDto,
  type ShiftsQueryDto,
  type ShiftStatus,
} from '@operix/contracts';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { hasStaffTenantAccess } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  conversationAssignments,
  conversations,
  employees,
  employeeShifts,
  leaveRequests,
  tasks,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class ShiftsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  async listShifts(
    principal: AuthenticatedPrincipal,
    query: ShiftsQueryDto,
  ): Promise<PaginatedResult<ShiftDto>> {
    const offset = (query.page - 1) * query.limit;
    const canManageShifts = principal.effectivePermissions.has('workforce.shifts.manage');
    const empReadScope = principal.effectivePermissions.get('workforce.employees.read');

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (!canManageShifts && empReadScope === 'OWN') {
        filters.push(eq(employees.userId, principal.userId));
      } else if (query.employeeId) {
        filters.push(eq(employeeShifts.employeeId, query.employeeId));
      }
      if (query.dateFrom) {
        filters.push(gte(employeeShifts.shiftDate, query.dateFrom));
      }
      if (query.dateTo) {
        filters.push(lte(employeeShifts.shiftDate, query.dateTo));
      }
      if (query.status) {
        filters.push(eq(employeeShifts.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(ilike(users.fullName, pattern), ilike(employees.employeeCode, pattern))!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(employeeShifts)
        .innerJoin(employees, eq(employees.id, employeeShifts.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          shiftDate: employeeShifts.shiftDate,
          startTime: employeeShifts.startTime,
          status: employeeShifts.status,
          employeeName: users.fullName,
          employeeCode: employees.employeeCode,
        },
        query.sortBy,
        query.sortOrder,
        desc(employeeShifts.shiftDate),
        asc(employeeShifts.startTime),
      );

      const rows = await tx
        .select({
          shift: employeeShifts,
          emp: {
            userId: employees.userId,
            employeeCode: employees.employeeCode,
          },
          fullName: users.fullName,
        })
        .from(employeeShifts)
        .innerJoin(employees, eq(employees.id, employeeShifts.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const empIds = Array.from(new Set(rows.map((r) => r.shift.employeeId)));
      const approvedLeaves =
        empIds.length > 0
          ? await tx
              .select({
                employeeId: leaveRequests.employeeId,
                status: leaveRequests.status,
                startDate: leaveRequests.startDate,
                endDate: leaveRequests.endDate,
              })
              .from(leaveRequests)
              .where(
                and(
                  inArray(leaveRequests.employeeId, empIds),
                  eq(leaveRequests.status, 'APPROVED'),
                ),
              )
          : [];

      const leavesByEmp = new Map<string, Array<{ status: string; startDate: string; endDate: string }>>();
      for (const lv of approvedLeaves) {
        const list = leavesByEmp.get(lv.employeeId) ?? [];
        list.push({ status: lv.status, startDate: lv.startDate, endDate: lv.endDate });
        leavesByEmp.set(lv.employeeId, list);
      }

      const items: ShiftDto[] = rows.map((r) => ({
        id: r.shift.id,
        employeeId: r.shift.employeeId,
        userId: r.emp.userId,
        employeeName: r.fullName,
        employeeCode: r.emp.employeeCode,
        shiftDate: r.shift.shiftDate,
        startTime: r.shift.startTime.toISOString(),
        endTime: r.shift.endTime.toISOString(),
        status: r.shift.status as ShiftStatus,
        handoverNotes: r.shift.handoverNotes,
        leaveConflictWarning: hasShiftLeaveConflict(
          r.shift.shiftDate,
          leavesByEmp.get(r.shift.employeeId) ?? [],
        ),
        createdAt: r.shift.createdAt.toISOString(),
        updatedAt: r.shift.updatedAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async createShift(input: {
    principal: AuthenticatedPrincipal;
    dto: CreateShiftDto;
    ipAddress: string | null;
  }): Promise<ShiftDto> {
    const start = new Date(input.dto.startTime);
    const end = new Date(input.dto.endTime);

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [emp] = await tx
        .select({
          id: employees.id,
          userId: employees.userId,
          employeeCode: employees.employeeCode,
          employmentStatus: employees.employmentStatus,
          fullName: users.fullName,
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(employees.id, input.dto.employeeId))
        .limit(1);

      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target employee not found.');
      }
      if (emp.employmentStatus === 'TERMINATED' || emp.employmentStatus === 'SUSPENDED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Cannot schedule shifts for suspended or terminated employees.',
        );
      }

      const approvedLeaves = await tx
        .select({
          status: leaveRequests.status,
          startDate: leaveRequests.startDate,
          endDate: leaveRequests.endDate,
        })
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.employeeId, emp.id),
            eq(leaveRequests.status, 'APPROVED'),
          ),
        );

      const leaveConflictWarning = hasShiftLeaveConflict(input.dto.shiftDate, approvedLeaves);

      const [created] = await tx
        .insert(employeeShifts)
        .values({
          employeeId: emp.id,
          shiftDate: input.dto.shiftDate,
          startTime: start,
          endTime: end,
          status: 'SCHEDULED',
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create employee shift');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.shift_created',
        entityType: 'employee_shift',
        entityId: created.id,
        afterData: {
          employeeId: emp.id,
          shiftDate: input.dto.shiftDate,
          leaveConflictWarning,
        },
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: null,
        aggregateType: 'employee_shift',
        aggregateId: created.id,
        eventName: 'workforce.shift_scheduled',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          shiftId: created.id,
          recipientUserId: emp.userId,
          shiftDate: input.dto.shiftDate,
          leaveConflictWarning,
        },
      });
      await this.outboxService.notifyRelayBestEffort(outboxId);

      return {
        id: created.id,
        employeeId: emp.id,
        userId: emp.userId,
        employeeName: emp.fullName,
        employeeCode: emp.employeeCode,
        shiftDate: created.shiftDate,
        startTime: created.startTime.toISOString(),
        endTime: created.endTime.toISOString(),
        status: created.status as ShiftStatus,
        handoverNotes: created.handoverNotes,
        leaveConflictWarning,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async handoverShift(input: {
    principal: AuthenticatedPrincipal;
    shiftId: string;
    dto: ShiftHandoverDto;
    ipAddress: string | null;
  }): Promise<ShiftHandoverResultDto> {
    const now = new Date();
    const needsReassignment =
      input.dto.taskIds.length > 0 || input.dto.conversationIds.length > 0;
    if (needsReassignment && !input.dto.reassignToUserId) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'A handover target user is required when reassigning tasks or conversations.',
      );
    }

    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({
          shift: employeeShifts,
          emp: {
            id: employees.id,
            userId: employees.userId,
            employeeCode: employees.employeeCode,
          },
          fullName: users.fullName,
        })
        .from(employeeShifts)
        .innerJoin(employees, eq(employees.id, employeeShifts.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(employeeShifts.id, input.shiftId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Shift record not found.');
      }

      const canManageAny =
        input.principal.effectivePermissions.has('workforce.shifts.manage') ||
        input.principal.effectivePermissions.has('tasks.assign');
      if (!canManageAny && row.emp.userId !== input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'You may only submit handover for your own active shift.',
        );
      }

      if (row.shift.status === 'CANCELLED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Cancelled shifts cannot be handed over.',
        );
      }

      let targetUserId: string | null = null;
      if (input.dto.reassignToUserId) {
        const [target] = await tx
          .select({ id: users.id, status: users.status, isPlatformStaff: users.isPlatformStaff })
          .from(users)
          .where(eq(users.id, input.dto.reassignToUserId))
          .limit(1);
        if (!target || target.status !== 'ACTIVE' || !target.isPlatformStaff) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Handover target user must be an ACTIVE platform staff account.',
          );
        }
        targetUserId = target.id;
      }

      const [updatedShift] = await tx
        .update(employeeShifts)
        .set({
          status: 'COMPLETED',
          handoverNotes: input.dto.handoverNotes.trim(),
          updatedAt: now,
        })
        .where(eq(employeeShifts.id, row.shift.id))
        .returning();

      let reassignedTasksCount = 0;
      let reassignedConversationsCount = 0;

      if (targetUserId && input.dto.taskIds.length > 0) {
        const candidateTasks = await tx
          .select()
          .from(tasks)
          .where(inArray(tasks.id, input.dto.taskIds));

        for (const t of candidateTasks) {
          if (t.tenantId !== null) {
            const ok = await hasStaffTenantAccess(tx, targetUserId, t.tenantId, now);
            if (!ok) {
              throw new DomainException(
                'VALIDATION_ERROR',
                `Handover target lacks assignment access to tenant for task "${t.title}".`,
              );
            }
          }
          await tx
            .update(tasks)
            .set({ assignedUserId: targetUserId, updatedAt: now })
            .where(eq(tasks.id, t.id));
          reassignedTasksCount += 1;
        }
      }

      if (targetUserId && input.dto.conversationIds.length > 0) {
        const candidateConvs = await tx
          .select({ id: conversations.id, tenantId: conversations.tenantId })
          .from(conversations)
          .where(inArray(conversations.id, input.dto.conversationIds));

        for (const conv of candidateConvs) {
          const ok = await hasStaffTenantAccess(tx, targetUserId, conv.tenantId, now);
          if (!ok) {
            throw new DomainException(
              'VALIDATION_ERROR',
              `Handover target lacks assignment access to tenant for conversation ${conv.id}.`,
            );
          }
          await tx
            .update(conversations)
            .set({ assignedUserId: targetUserId, updatedAt: now })
            .where(eq(conversations.id, conv.id));
          await tx.insert(conversationAssignments).values({
            tenantId: conv.tenantId,
            conversationId: conv.id,
            assignedToUserId: targetUserId,
            assignedByUserId: input.principal.userId,
            reason: input.dto.handoverNotes.trim(),
          });
          reassignedConversationsCount += 1;
        }
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.shift_handover',
        entityType: 'employee_shift',
        entityId: row.shift.id,
        afterData: {
          reassignToUserId: targetUserId,
          reassignedTasksCount,
          reassignedConversationsCount,
        },
        reason: input.dto.handoverNotes.trim(),
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: null,
        aggregateType: 'employee_shift',
        aggregateId: row.shift.id,
        eventName: 'workforce.shift_handover_completed',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          shiftId: row.shift.id,
          fromUserId: row.emp.userId,
          reassignToUserId: targetUserId,
          reassignedTasksCount,
          reassignedConversationsCount,
        },
      });

      const approvedLeaves = await tx
        .select({
          status: leaveRequests.status,
          startDate: leaveRequests.startDate,
          endDate: leaveRequests.endDate,
        })
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.employeeId, row.emp.id),
            eq(leaveRequests.status, 'APPROVED'),
          ),
        );

      return {
        outboxId,
        reassignedTasksCount,
        reassignedConversationsCount,
        shift: {
          id: updatedShift?.id ?? row.shift.id,
          employeeId: row.emp.id,
          userId: row.emp.userId,
          employeeName: row.fullName,
          employeeCode: row.emp.employeeCode,
          shiftDate: row.shift.shiftDate,
          startTime: row.shift.startTime.toISOString(),
          endTime: row.shift.endTime.toISOString(),
          status: (updatedShift?.status ?? 'COMPLETED') as ShiftStatus,
          handoverNotes: updatedShift?.handoverNotes ?? input.dto.handoverNotes.trim(),
          leaveConflictWarning: hasShiftLeaveConflict(row.shift.shiftDate, approvedLeaves),
          createdAt: row.shift.createdAt.toISOString(),
          updatedAt: (updatedShift?.updatedAt ?? now).toISOString(),
        },
      };
    });

    await this.outboxService.notifyRelayBestEffort(result.outboxId);
    return {
      shift: result.shift,
      reassignedTasksCount: result.reassignedTasksCount,
      reassignedConversationsCount: result.reassignedConversationsCount,
    };
  }
}
