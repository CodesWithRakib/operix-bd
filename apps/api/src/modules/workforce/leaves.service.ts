import { Inject, Injectable } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE } from '@operix/config';
import {
  doLeaveRangesOverlap,
  validateLeaveDateRange,
  type CreateLeaveDto,
  type DecideLeaveDto,
  type LeaveRequestDto,
  type LeavesQueryDto,
  type LeaveStatus,
  type LeaveType,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { employees, leaveRequests, users } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class LeavesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  async listLeaves(
    principal: AuthenticatedPrincipal,
    query: LeavesQueryDto,
  ): Promise<PaginatedResult<LeaveRequestDto>> {
    const offset = (query.page - 1) * query.limit;
    const canManage = principal.effectivePermissions.has('workforce.shifts.manage');
    const empScope = principal.effectivePermissions.get('workforce.employees.read');

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (!canManage && empScope === 'OWN') {
        filters.push(eq(employees.userId, principal.userId));
      } else if (query.employeeId) {
        filters.push(eq(leaveRequests.employeeId, query.employeeId));
      }
      if (query.status) {
        filters.push(eq(leaveRequests.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(users.fullName, pattern),
            ilike(employees.employeeCode, pattern),
            ilike(leaveRequests.reason, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(leaveRequests)
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          startDate: leaveRequests.startDate,
          endDate: leaveRequests.endDate,
          leaveType: leaveRequests.leaveType,
          status: leaveRequests.status,
          employeeName: users.fullName,
          createdAt: leaveRequests.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(leaveRequests.createdAt),
      );

      const rows = await tx
        .select({
          leave: leaveRequests,
          employeeUserId: employees.userId,
          employeeCode: employees.employeeCode,
          employeeName: users.fullName,
        })
        .from(leaveRequests)
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items: LeaveRequestDto[] = rows.map((r) => ({
        id: r.leave.id,
        employeeId: r.leave.employeeId,
        employeeUserId: r.employeeUserId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        leaveType: r.leave.leaveType as LeaveType,
        startDate: r.leave.startDate,
        endDate: r.leave.endDate,
        reason: r.leave.reason,
        status: r.leave.status as LeaveStatus,
        reviewedBy: r.leave.reviewedBy,
        reviewedAt: r.leave.reviewedAt ? r.leave.reviewedAt.toISOString() : null,
        createdAt: r.leave.createdAt.toISOString(),
        updatedAt: r.leave.updatedAt.toISOString(),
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

  async requestLeave(input: {
    principal: AuthenticatedPrincipal;
    dto: CreateLeaveDto;
    ipAddress: string | null;
  }): Promise<LeaveRequestDto> {
    const check = validateLeaveDateRange(input.dto.startDate, input.dto.endDate);
    if (!check.valid) {
      throw new DomainException('VALIDATION_ERROR', check.reason ?? 'Invalid leave dates.');
    }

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
        .where(eq(employees.userId, input.principal.userId))
        .limit(1);

      if (!emp || emp.employmentStatus === 'SUSPENDED' || emp.employmentStatus === 'TERMINATED') {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Only active employees may submit leave requests.',
        );
      }

      const activeLeaves = await tx
        .select({ startDate: leaveRequests.startDate, endDate: leaveRequests.endDate })
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.employeeId, emp.id),
            inArray(leaveRequests.status, ['PENDING', 'APPROVED']),
          ),
        );

      const overlapping = activeLeaves.some((l) =>
        doLeaveRangesOverlap(l.startDate, l.endDate, input.dto.startDate, input.dto.endDate),
      );
      if (overlapping) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'Requested leave dates overlap an existing pending or approved leave request.',
        );
      }

      const [created] = await tx
        .insert(leaveRequests)
        .values({
          employeeId: emp.id,
          leaveType: input.dto.leaveType,
          startDate: input.dto.startDate,
          endDate: input.dto.endDate,
          reason: input.dto.reason.trim(),
          status: 'PENDING',
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create leave request');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.leave_requested',
        entityType: 'leave_request',
        entityId: created.id,
        afterData: {
          leaveType: created.leaveType,
          startDate: created.startDate,
          endDate: created.endDate,
        },
        ipAddress: input.ipAddress,
      });

      return {
        id: created.id,
        employeeId: created.employeeId,
        employeeUserId: emp.userId,
        employeeName: emp.fullName,
        employeeCode: emp.employeeCode,
        leaveType: created.leaveType as LeaveType,
        startDate: created.startDate,
        endDate: created.endDate,
        reason: created.reason,
        status: created.status as LeaveStatus,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async decideLeave(input: {
    principal: AuthenticatedPrincipal;
    leaveId: string;
    dto: DecideLeaveDto;
    ipAddress: string | null;
  }): Promise<LeaveRequestDto> {
    const now = new Date();

    const result = await this.tenantDb.withPlatformScope(async (tx) => {
      const [row] = await tx
        .select({
          leave: leaveRequests,
          employeeUserId: employees.userId,
          employeeCode: employees.employeeCode,
          employeeName: users.fullName,
        })
        .from(leaveRequests)
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(leaveRequests.id, input.leaveId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Leave request not found.');
      }
      if (row.leave.status !== 'PENDING') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Leave request is already ${row.leave.status}.`,
        );
      }
      if (row.employeeUserId === input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Employees cannot approve or reject their own leave request.',
        );
      }

      const [updated] = await tx
        .update(leaveRequests)
        .set({
          status: input.dto.decision,
          reviewedBy: input.principal.userId,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(leaveRequests.id, row.leave.id))
        .returning();

      if (!updated) {
        throw new Error('Failed to decide leave request');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.leave_decided',
        entityType: 'leave_request',
        entityId: row.leave.id,
        beforeData: { status: row.leave.status },
        afterData: { status: updated.status },
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: null,
        aggregateType: 'leave_request',
        aggregateId: row.leave.id,
        eventName: 'workforce.leave_decided',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          leaveId: row.leave.id,
          recipientUserId: row.employeeUserId,
          decision: updated.status,
          startDate: updated.startDate,
          endDate: updated.endDate,
        },
      });

      return {
        outboxId,
        dto: {
          id: updated.id,
          employeeId: updated.employeeId,
          employeeUserId: row.employeeUserId,
          employeeName: row.employeeName,
          employeeCode: row.employeeCode,
          leaveType: updated.leaveType as LeaveType,
          startDate: updated.startDate,
          endDate: updated.endDate,
          reason: updated.reason,
          status: updated.status as LeaveStatus,
          reviewedBy: updated.reviewedBy,
          reviewedAt: updated.reviewedAt ? updated.reviewedAt.toISOString() : null,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      };
    });

    await this.outboxService.notifyRelayBestEffort(result.outboxId);
    return result.dto;
  }
}
