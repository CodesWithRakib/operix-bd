import { Inject, Injectable } from '@nestjs/common';
import { COD_CALLBACK_MAX_DAYS, COD_VERIFICATION_QUEUE } from '@operix/config';
import {
  validateFutureCallbackTimestamp,
  type AssignVerificationTaskDto,
  type CallbackScheduleDto,
  type CallbackScheduleStatus,
  type LogVerificationAttemptDto,
  type LogVerificationAttemptResponseDto,
  type OrderStatus,
  type PermissionKey,
  type ScheduleCallbackDto,
  type VerificationAttemptDto,
  type VerificationOutcome,
  type VerificationTaskDto,
  type VerificationTaskLineItemDto,
  type VerificationTasksQueryDto,
  type VerificationTaskStatus,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, isNotNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { hasStaffTenantAccess } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  callbackSchedules,
  clientProfiles,
  customers,
  orderItems,
  orders,
  subscriptions,
  tenantMembers,
  tenantSettings,
  users,
  verificationAttempts,
  verificationTasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { OrdersService } from '../orders/orders.service.js';
import { UsageMeteringService } from '../subscriptions/usage-metering.service.js';
import { VerificationLifecycleService } from './verification-lifecycle.service.js';

export function computeNextAttemptEscalation(params: {
  currentAttemptCount: number;
  maxAttempts: number;
  outcome: VerificationOutcome;
}): {
  nextAttemptCount: number;
  shouldEscalate: boolean;
} {
  const nextAttemptCount = params.currentAttemptCount + 1;
  const retryableMiss = params.outcome === 'NO_ANSWER' || params.outcome === 'BUSY';
  const shouldEscalate = retryableMiss && nextAttemptCount >= params.maxAttempts;
  return { nextAttemptCount, shouldEscalate };
}

@Injectable()
export class VerificationService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(VerificationLifecycleService)
    private readonly lifecycle: VerificationLifecycleService,
    @Inject(UsageMeteringService) private readonly usageMetering: UsageMeteringService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  private getScope(principal: AuthenticatedPrincipal, permKey: PermissionKey) {
    return principal.effectivePermissions.get(permKey) ?? null;
  }

  private assertTaskScope(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
    assignedUserId: string | null,
  ): void {
    const scope = this.getScope(principal, permKey);
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', `Missing permission: ${permKey}`);
    }
    if (scope === 'ASSIGNED' && assignedUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Assigned scope restricts access to verification tasks assigned to you.',
      );
    }
  }

  private async hydrateTasksInTx(
    tx: OperixTx,
    principal: AuthenticatedPrincipal,
    tenantId: string,
    taskIds: readonly string[],
  ): Promise<VerificationTaskDto[]> {
    if (taskIds.length === 0) {
      return [];
    }

    const canRevealPii = principal.effectivePermissions.has('customers.pii.unmasked');
    const [settingsRow] = await tx
      .select({ codMaxAttempts: tenantSettings.codMaxAttempts })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);
    const maxAttempts = settingsRow?.codMaxAttempts ?? 3;

    const [profileRow] = await tx
      .select({
        brandName: clientProfiles.brandName,
        deliveryPolicyText: clientProfiles.deliveryPolicyText,
        refundPolicyText: clientProfiles.refundPolicyText,
      })
      .from(clientProfiles)
      .where(eq(clientProfiles.tenantId, tenantId))
      .limit(1);

    const rows = await tx
      .select({
        task: verificationTasks,
        order: orders,
        customerDisplayName: customers.displayName,
        assignedUserName: users.fullName,
      })
      .from(verificationTasks)
      .innerJoin(orders, eq(orders.id, verificationTasks.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(users, eq(users.id, verificationTasks.assignedUserId))
      .where(and(eq(verificationTasks.tenantId, tenantId), inArray(verificationTasks.id, [...taskIds])));

    const orderIds = rows.map((r) => r.order.id);
    const itemRows =
      orderIds.length > 0
        ? await tx
            .select()
            .from(orderItems)
            .where(and(eq(orderItems.tenantId, tenantId), inArray(orderItems.orderId, orderIds)))
        : [];

    const attemptRows = await tx
      .select({
        attempt: verificationAttempts,
        actorUserName: users.fullName,
      })
      .from(verificationAttempts)
      .leftJoin(users, eq(users.id, verificationAttempts.actorUserId))
      .where(
        and(
          eq(verificationAttempts.tenantId, tenantId),
          inArray(verificationAttempts.verificationTaskId, [...taskIds]),
        ),
      )
      .orderBy(desc(verificationAttempts.createdAt));

    const callbackRows = await tx
      .select()
      .from(callbackSchedules)
      .where(
        and(
          eq(callbackSchedules.tenantId, tenantId),
          inArray(callbackSchedules.verificationTaskId, [...taskIds]),
        ),
      )
      .orderBy(desc(callbackSchedules.createdAt));

    const itemsByOrderId = new Map<string, VerificationTaskLineItemDto[]>();
    for (const item of itemRows) {
      const list = itemsByOrderId.get(item.orderId) ?? [];
      list.push({
        id: item.id,
        productNameSnapshot: item.productNameSnapshot,
        variantNameSnapshot: item.variantNameSnapshot,
        skuSnapshot: item.skuSnapshot,
        unitPriceMinor: item.unitPriceMinor,
        quantity: item.quantity,
        lineTotalMinor: item.lineTotalMinor,
      });
      itemsByOrderId.set(item.orderId, list);
    }

    const attemptsByTaskId = new Map<string, VerificationAttemptDto[]>();
    for (const row of attemptRows) {
      const list = attemptsByTaskId.get(row.attempt.verificationTaskId) ?? [];
      list.push({
        id: row.attempt.id,
        verificationTaskId: row.attempt.verificationTaskId,
        orderId: row.attempt.orderId,
        actorUserId: row.attempt.actorUserId,
        actorUserName: row.actorUserName ?? null,
        outcome: row.attempt.outcome as VerificationOutcome,
        notes: row.attempt.notes,
        durationSeconds: row.attempt.durationSeconds,
        createdAt: row.attempt.createdAt.toISOString(),
      });
      attemptsByTaskId.set(row.attempt.verificationTaskId, list);
    }

    const callbacksByTaskId = new Map<string, CallbackScheduleDto[]>();
    for (const cb of callbackRows) {
      const list = callbacksByTaskId.get(cb.verificationTaskId) ?? [];
      list.push({
        id: cb.id,
        verificationTaskId: cb.verificationTaskId,
        scheduledFor: cb.scheduledFor.toISOString(),
        status: cb.status as CallbackScheduleStatus,
        createdBy: cb.createdBy,
        createdAt: cb.createdAt.toISOString(),
      });
      callbacksByTaskId.set(cb.verificationTaskId, list);
    }

    const rowById = new Map(rows.map((r) => [r.task.id, r]));
    const nowMs = Date.now();

    return taskIds
      .map((id) => rowById.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map((r) => {
        const snap = r.order.shippingAddressSnapshot;
        const nextCbMs = r.task.nextCallbackAt?.getTime() ?? null;
        const isTerminal = r.task.status === 'CONFIRMED' || r.task.status === 'CANCELLED';
        return {
          id: r.task.id,
          tenantId: r.task.tenantId,
          orderId: r.order.id,
          orderNumber: r.order.orderNumber,
          orderStatus: r.order.status as OrderStatus,
          customerId: r.order.customerId,
          customerDisplayName: r.customerDisplayName,
          phoneMasked: snap.phoneMasked,
          phone: canRevealPii ? this.aes.decrypt(snap.phoneEncrypted, 'pii') : null,
          district: snap.district,
          area: snap.area,
          addressLine: canRevealPii ? this.aes.decrypt(snap.addressLineEncrypted, 'pii') : null,
          codCollectibleMinor: r.order.codCollectibleMinor,
          totalMinor: r.order.totalMinor,
          currency: 'BDT',
          brandName: profileRow?.brandName ?? null,
          deliveryPolicyText: profileRow?.deliveryPolicyText ?? null,
          refundPolicyText: profileRow?.refundPolicyText ?? null,
          assignedUserId: r.task.assignedUserId,
          assignedUserName: r.assignedUserName ?? null,
          status: r.task.status as VerificationTaskStatus,
          attemptCount: r.task.attemptCount,
          maxAttempts,
          advisoryRiskFlags: r.task.advisoryRiskFlags ?? [],
          nextCallbackAt: r.task.nextCallbackAt?.toISOString() ?? null,
          isCallbackDue: !isTerminal && nextCbMs !== null && nextCbMs <= nowMs,
          completedAt: r.task.completedAt?.toISOString() ?? null,
          items: itemsByOrderId.get(r.order.id) ?? [],
          attempts: attemptsByTaskId.get(r.task.id) ?? [],
          callbacks: callbacksByTaskId.get(r.task.id) ?? [],
          createdAt: r.task.createdAt.toISOString(),
          updatedAt: r.task.updatedAt.toISOString(),
        } satisfies VerificationTaskDto;
      });
  }

  async listTasks(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: VerificationTasksQueryDto,
  ): Promise<PaginatedResult<VerificationTaskDto>> {
    const scope = this.getScope(principal, 'verification.tasks.read');
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(verificationTasks.tenantId, tenantId)];

      if (scope === 'ASSIGNED') {
        filters.push(eq(verificationTasks.assignedUserId, principal.userId));
      } else if (query.assignedUserId) {
        filters.push(eq(verificationTasks.assignedUserId, query.assignedUserId));
      }

      if (query.status) {
        filters.push(eq(verificationTasks.status, query.status));
      }

      if (query.dueOnly) {
        filters.push(
          inArray(verificationTasks.status, ['PENDING', 'IN_PROGRESS', 'CALLBACK_SCHEDULED']),
        );
        filters.push(isNotNull(verificationTasks.nextCallbackAt));
        filters.push(lte(verificationTasks.nextCallbackAt, new Date()));
      }

      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(orders.orderNumber, pattern),
            ilike(customers.displayName, pattern),
          )!,
        );
      }

      const [totalAgg] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(verificationTasks)
        .innerJoin(orders, eq(orders.id, verificationTasks.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters));

      const defaultPriorityOrder = [
        sql`CASE
          WHEN ${verificationTasks.status} IN ('PENDING', 'IN_PROGRESS', 'CALLBACK_SCHEDULED')
            AND ${verificationTasks.nextCallbackAt} IS NOT NULL
            AND ${verificationTasks.nextCallbackAt} <= NOW() THEN 0
          WHEN ${verificationTasks.status} = 'ESCALATED' THEN 1
          WHEN ${verificationTasks.status} = 'CALLBACK_SCHEDULED' THEN 2
          WHEN ${verificationTasks.status} IN ('PENDING', 'IN_PROGRESS') THEN 3
          ELSE 4
        END ASC`,
        sql`${verificationTasks.nextCallbackAt} ASC NULLS LAST`,
        asc(verificationTasks.createdAt),
      ];

      const orderExprs = resolveSortOrder(
        {
          orderNumber: orders.orderNumber,
          customerName: customers.displayName,
          status: verificationTasks.status,
          attemptCount: verificationTasks.attemptCount,
          nextCallbackAt: verificationTasks.nextCallbackAt,
          createdAt: verificationTasks.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        ...defaultPriorityOrder,
      );

      const orderedIdsRows = await tx
        .select({ id: verificationTasks.id })
        .from(verificationTasks)
        .innerJoin(orders, eq(orders.id, verificationTasks.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateTasksInTx(
        tx,
        principal,
        tenantId,
        orderedIdsRows.map((r) => r.id),
      );

      const total = totalAgg?.total ?? 0;
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async assignTask(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    taskId: string;
    dto: AssignVerificationTaskDto;
    ipAddress: string | null;
  }): Promise<VerificationTaskDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [task] = await tx
        .select()
        .from(verificationTasks)
        .where(
          and(
            eq(verificationTasks.tenantId, input.tenantId),
            eq(verificationTasks.id, input.taskId),
          ),
        )
        .for('update');

      if (!task) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Verification task not found.');
      }
      if (task.status === 'CONFIRMED' || task.status === 'CANCELLED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot assign verification task in terminal status ${task.status}.`,
        );
      }

      if (input.dto.assignedUserId) {
        const [activeUser] = await tx
          .select({ id: users.id, status: users.status, isPlatformStaff: users.isPlatformStaff })
          .from(users)
          .where(eq(users.id, input.dto.assignedUserId))
          .limit(1);

        if (!activeUser || activeUser.status !== 'ACTIVE') {
          throw new DomainException('VALIDATION_ERROR', 'Selected assignee user is not active.');
        }

        if (activeUser.isPlatformStaff) {
          const permitted = await this.tenantDb.withPlatformScope((ptx) =>
            hasStaffTenantAccess(ptx, activeUser.id, input.tenantId),
          );
          if (!permitted) {
            throw new DomainException(
              'VALIDATION_ERROR',
              'Staff member is not assigned to this client tenant.',
            );
          }
        } else {
          const [member] = await tx
            .select({ id: tenantMembers.id })
            .from(tenantMembers)
            .where(
              and(
                eq(tenantMembers.tenantId, input.tenantId),
                eq(tenantMembers.userId, activeUser.id),
                eq(tenantMembers.status, 'ACTIVE'),
              ),
            )
            .limit(1);
          if (!member) {
            throw new DomainException(
              'VALIDATION_ERROR',
              'User is not an active member of this tenant.',
            );
          }
        }
      }

      await tx
        .update(verificationTasks)
        .set({
          assignedUserId: input.dto.assignedUserId,
          updatedAt: new Date(),
        })
        .where(eq(verificationTasks.id, task.id));

      await tx
        .update(orders)
        .set({
          assignedUserId: input.dto.assignedUserId,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, task.orderId)));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'verification.assigned',
        entityType: 'verification_task',
        entityId: task.id,
        beforeData: { assignedUserId: task.assignedUserId },
        afterData: { assignedUserId: input.dto.assignedUserId },
        reason: input.dto.reason ?? null,
        ipAddress: input.ipAddress,
      });

      const hydrated = await this.hydrateTasksInTx(tx, input.principal, input.tenantId, [task.id]);
      if (!hydrated[0]) {
        throw new Error('Failed to load verification task after assignment');
      }
      return hydrated[0];
    });
  }

  async scheduleCallback(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    taskId: string;
    dto: ScheduleCallbackDto;
    ipAddress: string | null;
  }): Promise<CallbackScheduleDto> {
    let scheduledDate: Date;
    try {
      scheduledDate = validateFutureCallbackTimestamp(
        input.dto.scheduledFor,
        Date.now(),
        COD_CALLBACK_MAX_DAYS,
      );
    } catch (err) {
      throw new DomainException(
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Invalid callback timestamp.',
      );
    }

    const { schedule, cancelledOldIds } = await this.tenantDb.withTenant(
      input.tenantId,
      async (tx) => {
        const [task] = await tx
          .select()
          .from(verificationTasks)
          .where(
            and(
              eq(verificationTasks.tenantId, input.tenantId),
              eq(verificationTasks.id, input.taskId),
            ),
          )
          .for('update');

        if (!task) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Verification task not found.');
        }
        this.assertTaskScope(input.principal, 'verification.attempts.create', task.assignedUserId);

        if (task.status === 'CONFIRMED' || task.status === 'CANCELLED') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Cannot schedule callback for verification task in status ${task.status}.`,
          );
        }

        const cancelledOld = await tx
          .update(callbackSchedules)
          .set({ status: 'CANCELLED' })
          .where(
            and(
              eq(callbackSchedules.tenantId, input.tenantId),
              eq(callbackSchedules.verificationTaskId, task.id),
              eq(callbackSchedules.status, 'PENDING'),
            ),
          )
          .returning({ id: callbackSchedules.id });

        const [createdSchedule] = await tx
          .insert(callbackSchedules)
          .values({
            tenantId: input.tenantId,
            verificationTaskId: task.id,
            scheduledFor: scheduledDate,
            status: 'PENDING',
            createdBy: input.principal.userId,
          })
          .returning();

        if (!createdSchedule) {
          throw new Error('Failed to insert callback schedule');
        }

        await tx
          .update(verificationTasks)
          .set({
            status: 'CALLBACK_SCHEDULED',
            nextCallbackAt: scheduledDate,
            updatedAt: new Date(),
          })
          .where(eq(verificationTasks.id, task.id));

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'verification.callback_scheduled',
          entityType: 'verification_task',
          entityId: task.id,
          afterData: {
            scheduleId: createdSchedule.id,
            scheduledFor: scheduledDate.toISOString(),
          },
          reason: input.dto.notes ?? null,
          ipAddress: input.ipAddress,
        });

        return {
          schedule: createdSchedule,
          task,
          cancelledOldIds: cancelledOld.map((r) => r.id),
        };
      },
    );

    await this.lifecycle.cancelDelayedCallbackJobs(cancelledOldIds);
    await this.lifecycle.scheduleDelayedCallbackJob({
      scheduleId: schedule.id,
      tenantId: input.tenantId,
      verificationTaskId: schedule.verificationTaskId,
      orderId: schedule.verificationTaskId,
      scheduledFor: scheduledDate,
    });

    return {
      id: schedule.id,
      verificationTaskId: schedule.verificationTaskId,
      scheduledFor: schedule.scheduledFor.toISOString(),
      status: schedule.status as CallbackScheduleStatus,
      createdBy: schedule.createdBy,
      createdAt: schedule.createdAt.toISOString(),
    };
  }

  async logAttempt(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    taskId: string;
    dto: LogVerificationAttemptDto;
    ipAddress: string | null;
  }): Promise<LogVerificationAttemptResponseDto> {
    let callbackDate: Date | null = null;
    if (input.dto.outcome === 'CALLBACK_REQUESTED') {
      if (!input.dto.callbackAt) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'callbackAt is required when outcome is CALLBACK_REQUESTED.',
        );
      }
      try {
        callbackDate = validateFutureCallbackTimestamp(
          input.dto.callbackAt,
          Date.now(),
          COD_CALLBACK_MAX_DAYS,
        );
      } catch (err) {
        throw new DomainException(
          'VALIDATION_ERROR',
          err instanceof Error ? err.message : 'Invalid callback timestamp.',
        );
      }
    }

    const txRes = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [task] = await tx
        .select()
        .from(verificationTasks)
        .where(
          and(
            eq(verificationTasks.tenantId, input.tenantId),
            eq(verificationTasks.id, input.taskId),
          ),
        )
        .for('update');

      if (!task) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Verification task not found.');
      }
      this.assertTaskScope(input.principal, 'verification.attempts.create', task.assignedUserId);

      if (task.status === 'CONFIRMED' || task.status === 'CANCELLED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Verification task is already in terminal status ${task.status}.`,
        );
      }

      const [settingsRow] = await tx
        .select({ codMaxAttempts: tenantSettings.codMaxAttempts })
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, input.tenantId))
        .limit(1);
      const maxAttempts = settingsRow?.codMaxAttempts ?? 3;

      const [insertedAttempt] = await tx
        .insert(verificationAttempts)
        .values({
          tenantId: input.tenantId,
          verificationTaskId: task.id,
          orderId: task.orderId,
          actorUserId: input.principal.userId,
          outcome: input.dto.outcome,
          notes: input.dto.notes ?? null,
          durationSeconds: input.dto.durationSeconds ?? null,
        })
        .returning();

      if (!insertedAttempt) {
        throw new Error('Failed to record verification attempt');
      }

      const [activeSub] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, input.tenantId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);

      if (activeSub) {
        await this.usageMetering.recordUsageInTx(tx, {
          tenantId: input.tenantId,
          subscriptionId: activeSub.id,
          metricKey: 'COD_CALLS',
          sourceEntityType: 'verification_attempt',
          sourceEntityId: insertedAttempt.id,
          quantity: 1,
        });
      }

      const { nextAttemptCount, shouldEscalate } = computeNextAttemptEscalation({
        currentAttemptCount: task.attemptCount,
        maxAttempts,
        outcome: input.dto.outcome,
      });

      const outboxIds: string[] = [];
      let cancelledJobScheduleIds: string[] = [];
      let newCallbackRow: typeof callbackSchedules.$inferSelect | null = null;
      let orderStatusAfter: OrderStatus;

      if (input.dto.outcome === 'CONFIRMED') {
        const now = new Date();
        orderStatusAfter = await this.ordersService.confirmAndReadyToShipInTx(tx, {
          tenantId: input.tenantId,
          orderId: task.orderId,
          actorUserId: input.principal.userId,
          reason: input.dto.notes ?? 'Confirmed by buyer during COD verification call',
          ipAddress: input.ipAddress,
        });

        await tx
          .update(verificationTasks)
          .set({
            status: 'CONFIRMED',
            attemptCount: nextAttemptCount,
            nextCallbackAt: null,
            completedAt: now,
            updatedAt: now,
          })
          .where(eq(verificationTasks.id, task.id));

        const closedPending = await tx
          .update(callbackSchedules)
          .set({ status: 'COMPLETED' })
          .where(
            and(
              eq(callbackSchedules.tenantId, input.tenantId),
              eq(callbackSchedules.verificationTaskId, task.id),
              inArray(callbackSchedules.status, ['PENDING', 'TRIGGERED']),
            ),
          )
          .returning({ id: callbackSchedules.id });
        cancelledJobScheduleIds = closedPending.map((r) => r.id);
      } else if (input.dto.outcome === 'CALLBACK_REQUESTED' && callbackDate) {
        const cancelledOld = await tx
          .update(callbackSchedules)
          .set({ status: 'CANCELLED' })
          .where(
            and(
              eq(callbackSchedules.tenantId, input.tenantId),
              eq(callbackSchedules.verificationTaskId, task.id),
              eq(callbackSchedules.status, 'PENDING'),
            ),
          )
          .returning({ id: callbackSchedules.id });
        cancelledJobScheduleIds = cancelledOld.map((r) => r.id);

        const [createdCb] = await tx
          .insert(callbackSchedules)
          .values({
            tenantId: input.tenantId,
            verificationTaskId: task.id,
            scheduledFor: callbackDate,
            status: 'PENDING',
            createdBy: input.principal.userId,
          })
          .returning();
        if (!createdCb) {
          throw new Error('Failed to create callback schedule');
        }
        newCallbackRow = createdCb;

        await tx
          .update(verificationTasks)
          .set({
            status: 'CALLBACK_SCHEDULED',
            attemptCount: nextAttemptCount,
            nextCallbackAt: callbackDate,
            updatedAt: new Date(),
          })
          .where(eq(verificationTasks.id, task.id));

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'verification.callback_scheduled',
          entityType: 'verification_task',
          entityId: task.id,
          afterData: {
            scheduleId: createdCb.id,
            scheduledFor: callbackDate.toISOString(),
          },
          reason: input.dto.notes ?? null,
          ipAddress: input.ipAddress,
        });

        orderStatusAfter = await this.ordersService.getOrderStatusInTx(
          tx,
          input.tenantId,
          task.orderId,
        );
      } else if (input.dto.outcome === 'WRONG_NUMBER') {
        orderStatusAfter = await this.ordersService.putOrderOnHoldInTx(tx, {
          tenantId: input.tenantId,
          orderId: task.orderId,
          actorUserId: input.principal.userId,
          reason: input.dto.notes ?? 'Wrong phone number reached during COD verification call',
          ipAddress: input.ipAddress,
        });

        const cleared = await tx
          .update(callbackSchedules)
          .set({ status: 'CANCELLED' })
          .where(
            and(
              eq(callbackSchedules.tenantId, input.tenantId),
              eq(callbackSchedules.verificationTaskId, task.id),
              eq(callbackSchedules.status, 'PENDING'),
            ),
          )
          .returning({ id: callbackSchedules.id });
        cancelledJobScheduleIds = cleared.map((r) => r.id);

        await tx
          .update(verificationTasks)
          .set({
            status: 'ESCALATED',
            attemptCount: nextAttemptCount,
            nextCallbackAt: null,
            updatedAt: new Date(),
          })
          .where(eq(verificationTasks.id, task.id));

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'verification.escalated',
          entityType: 'verification_task',
          entityId: task.id,
          afterData: { reason: 'WRONG_NUMBER', attemptCount: nextAttemptCount },
          ipAddress: input.ipAddress,
        });
      } else if (input.dto.outcome === 'CANCEL_REQUESTED') {
        const cancelResult = await this.ordersService.requestCancelInTx(tx, {
          principal: input.principal,
          tenantId: input.tenantId,
          orderId: task.orderId,
          dto: {
            reason: input.dto.notes?.trim() || 'Buyer requested cancellation during COD verification call',
          },
          ipAddress: input.ipAddress,
        });
        if (cancelResult.outboxId) {
          outboxIds.push(cancelResult.outboxId);
        }
        cancelledJobScheduleIds = cancelResult.cancelledCallbackScheduleIds;
        orderStatusAfter = cancelResult.res.order.status;

        if (cancelResult.res.approvalRequired) {
          await tx
            .update(verificationTasks)
            .set({
              status: 'ESCALATED',
              attemptCount: nextAttemptCount,
              nextCallbackAt: null,
              updatedAt: new Date(),
            })
            .where(eq(verificationTasks.id, task.id));
        } else {
          await tx
            .update(verificationTasks)
            .set({
              status: 'CANCELLED',
              attemptCount: nextAttemptCount,
              nextCallbackAt: null,
              completedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(verificationTasks.id, task.id));
        }
      } else {
        // NO_ANSWER or BUSY
        const completedDue = await tx
          .update(callbackSchedules)
          .set({ status: 'COMPLETED' })
          .where(
            and(
              eq(callbackSchedules.tenantId, input.tenantId),
              eq(callbackSchedules.verificationTaskId, task.id),
              inArray(callbackSchedules.status, ['PENDING', 'TRIGGERED']),
            ),
          )
          .returning({ id: callbackSchedules.id });
        cancelledJobScheduleIds = completedDue.map((r) => r.id);

        const nextStatus: VerificationTaskStatus = shouldEscalate ? 'ESCALATED' : 'PENDING';
        const suggestedRetryAt = shouldEscalate
          ? null
          : new Date(Date.now() + 2 * 60 * 60 * 1000);

        await tx
          .update(verificationTasks)
          .set({
            status: nextStatus,
            attemptCount: nextAttemptCount,
            nextCallbackAt: suggestedRetryAt,
            updatedAt: new Date(),
          })
          .where(eq(verificationTasks.id, task.id));

        if (shouldEscalate) {
          await this.auditService.record(tx, {
            tenantId: input.tenantId,
            actorUserId: input.principal.userId,
            actorType: 'USER',
            action: 'verification.escalated',
            entityType: 'verification_task',
            entityId: task.id,
            afterData: {
              outcome: input.dto.outcome,
              attemptCount: nextAttemptCount,
              maxAttempts,
            },
            ipAddress: input.ipAddress,
          });

          const escOutboxId = await this.outboxService.writeInTx(tx, {
            tenantId: input.tenantId,
            aggregateType: 'verification_task',
            aggregateId: task.id,
            eventName: 'verification.escalated',
            queueName: COD_VERIFICATION_QUEUE,
            payload: {
              tenantId: input.tenantId,
              verificationTaskId: task.id,
              orderId: task.orderId,
              attemptCount: nextAttemptCount,
              maxAttempts,
            },
          });
          outboxIds.push(escOutboxId);
        }

        orderStatusAfter = await this.ordersService.getOrderStatusInTx(
          tx,
          input.tenantId,
          task.orderId,
        );
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'verification.attempt_logged',
        entityType: 'verification_task',
        entityId: task.id,
        afterData: {
          attemptId: insertedAttempt.id,
          outcome: input.dto.outcome,
          attemptCount: nextAttemptCount,
          orderStatus: orderStatusAfter,
        },
        reason: input.dto.notes ?? null,
        ipAddress: input.ipAddress,
      });

      const hydrated = await this.hydrateTasksInTx(tx, input.principal, input.tenantId, [task.id]);
      if (!hydrated[0]) {
        throw new Error('Failed to load verification task after logging attempt');
      }

      return {
        task: hydrated[0],
        orderStatus: orderStatusAfter,
        newCallbackRow,
        cancelledJobScheduleIds,
        outboxIds,
      };
    });

    await this.lifecycle.cancelDelayedCallbackJobs(txRes.cancelledJobScheduleIds);
    if (txRes.newCallbackRow && callbackDate) {
      await this.lifecycle.scheduleDelayedCallbackJob({
        scheduleId: txRes.newCallbackRow.id,
        tenantId: input.tenantId,
        verificationTaskId: txRes.newCallbackRow.verificationTaskId,
        orderId: txRes.task.orderId,
        scheduledFor: callbackDate,
      });
    }
    for (const obId of txRes.outboxIds) {
      await this.outboxService.notifyRelayBestEffort(obId);
    }

    return {
      task: txRes.task,
      orderStatus: txRes.orderStatus,
      callbackSchedule: txRes.newCallbackRow
        ? {
            id: txRes.newCallbackRow.id,
            verificationTaskId: txRes.newCallbackRow.verificationTaskId,
            scheduledFor: txRes.newCallbackRow.scheduledFor.toISOString(),
            status: txRes.newCallbackRow.status as CallbackScheduleStatus,
            createdBy: txRes.newCallbackRow.createdBy,
            createdAt: txRes.newCallbackRow.createdAt.toISOString(),
          }
        : null,
    };
  }
}
