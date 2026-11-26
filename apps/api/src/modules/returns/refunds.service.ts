import { Inject, Injectable } from '@nestjs/common';
import {
  REALTIME_EVENTS,
  type ApproveRefundDto,
  type ApprovalStatus,
  type CreateRefundDto,
  type ExecuteRefundDto,
  type RefundDto,
  type RefundMethod,
  type RefundStatus,
} from '@operix/contracts';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  clientApprovals,
  refunds,
  returnRequests,
  tenantSettings,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { RefundCalculatorService } from './refund-calculator.service.js';

@Injectable()
export class RefundsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(RefundCalculatorService) private readonly calculator: RefundCalculatorService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  async mapRefundRowInTx(
    tx: OperixTx,
    tenantId: string,
    row: typeof refunds.$inferSelect,
  ): Promise<RefundDto> {
    const userIds = Array.from(
      new Set(
        [row.requestedBy, row.approvedBy, row.executedBy].filter(
          (v): v is string => typeof v === 'string',
        ),
      ),
    );
    const userRows =
      userIds.length > 0
        ? await tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : [];
    const nameMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    const [approval] = await tx
      .select({ id: clientApprovals.id, status: clientApprovals.status })
      .from(clientApprovals)
      .where(
        and(
          eq(clientApprovals.tenantId, tenantId),
          eq(clientApprovals.entityType, 'refund'),
          eq(clientApprovals.entityId, row.id),
        ),
      )
      .orderBy(desc(clientApprovals.createdAt))
      .limit(1);

    return {
      id: row.id,
      tenantId: row.tenantId,
      returnRequestId: row.returnRequestId,
      orderId: row.orderId,
      eligibleAmountMinor: row.eligibleAmountMinor,
      approvedAmountMinor: row.approvedAmountMinor,
      overrideUsed: row.overrideUsed,
      method: row.method as RefundMethod,
      status: row.status as RefundStatus,
      providerReference: row.providerReference,
      requestedBy: row.requestedBy,
      requestedByName: nameMap.get(row.requestedBy) ?? null,
      approvedBy: row.approvedBy,
      approvedByName: row.approvedBy ? (nameMap.get(row.approvedBy) ?? null) : null,
      executedBy: row.executedBy,
      executedByName: row.executedBy ? (nameMap.get(row.executedBy) ?? null) : null,
      executedAt: row.executedAt?.toISOString() ?? null,
      clientApprovalId: approval?.id ?? null,
      clientApprovalStatus: (approval?.status as ApprovalStatus) ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async requestRefund(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    returnId: string;
    dto: CreateRefundDto;
    ipAddress: string | null;
  }): Promise<RefundDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [retRow] = await tx
        .select()
        .from(returnRequests)
        .where(
          and(eq(returnRequests.tenantId, input.tenantId), eq(returnRequests.id, input.returnId)),
        )
        .for('update');

      if (!retRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
      }

      if (
        retRow.status === 'REJECTED' ||
        retRow.status === 'CANCELLED' ||
        retRow.status === 'REFUNDED'
      ) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot request refund for return in status ${retRow.status}.`,
        );
      }

      const [existingOpen] = await tx
        .select({ id: refunds.id, status: refunds.status })
        .from(refunds)
        .where(
          and(
            eq(refunds.tenantId, input.tenantId),
            eq(refunds.returnRequestId, retRow.id),
            inArray(refunds.status, ['PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'COMPLETED']),
          ),
        )
        .limit(1);

      if (existingOpen) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `An active or completed refund (${existingOpen.status}) already exists for this return request.`,
        );
      }

      const calc = await this.calculator.calculateEligibleInTx(tx, {
        tenantId: input.tenantId,
        returnRequestId: retRow.id,
        includeDeliveryFee: input.dto.includeDeliveryFee,
      });

      const requestedOverride = input.dto.overrideAmountMinor;
      let overrideUsed = false;
      let approvedAmountMinor = calc.eligibleAmountMinor;

      if (requestedOverride !== undefined && requestedOverride > calc.eligibleAmountMinor) {
        if (!input.principal.effectivePermissions.has('refunds.approve')) {
          throw new DomainException(
            'PERMISSION_DENIED',
            'Overriding calculated refund amount requires refunds.approve (PERM-059).',
          );
        }
        if (!input.dto.overrideReason || input.dto.overrideReason.trim().length < 10) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Override reason of at least 10 characters is required when exceeding eligible refund amount.',
          );
        }
        overrideUsed = true;
        approvedAmountMinor = requestedOverride;
      } else if (requestedOverride !== undefined) {
        approvedAmountMinor = requestedOverride;
      }

      if (approvedAmountMinor === 0 && !overrideUsed) {
        throw new DomainException(
          'VALIDATION_ERROR',
          calc.codCollectedOrDelivered
            ? 'Computed eligible refund is 0 BDT.'
            : 'Eligible refund is 0 BDT because COD parcel was never delivered or collected (unpaid RTO).',
        );
      }

      const [inserted] = await tx
        .insert(refunds)
        .values({
          tenantId: input.tenantId,
          returnRequestId: retRow.id,
          orderId: calc.orderId,
          eligibleAmountMinor: calc.eligibleAmountMinor,
          approvedAmountMinor,
          overrideUsed,
          overrideReason: input.dto.overrideReason ?? null,
          method: input.dto.method,
          status: 'PENDING_APPROVAL',
          requestedBy: input.principal.userId,
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed inserting refund request');
      }

      const [settingsRow] = await tx
        .select({ threshold: tenantSettings.refundClientApprovalThresholdMinor })
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, input.tenantId))
        .limit(1);

      const threshold = settingsRow?.threshold ?? 100000; // Default BDT 1,000
      if (approvedAmountMinor > threshold && input.principal.isPlatformStaff) {
        await tx.insert(clientApprovals).values({
          tenantId: input.tenantId,
          approvalType: 'REFUND_THRESHOLD',
          entityType: 'refund',
          entityId: inserted.id,
          requestedBy: input.principal.userId,
          status: 'PENDING',
          payloadSnapshot: {
            returnNumber: retRow.returnNumber,
            eligibleAmountMinor: calc.eligibleAmountMinor,
            approvedAmountMinor,
            method: input.dto.method,
          },
        });

        await this.outboxService.writeInTx(tx, {
          tenantId: input.tenantId,
          aggregateType: 'refund',
          aggregateId: inserted.id,
          eventName: REALTIME_EVENTS.RETURNS_CLIENT_APPROVAL_NEEDED,
          queueName: 'notifications',
          payload: {
            tenantId: input.tenantId,
            returnRequestId: retRow.id,
            refundId: inserted.id,
            approvedAmountMinor,
          },
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'refunds.requested',
        entityType: 'refund',
        entityId: inserted.id,
        afterData: {
          returnRequestId: retRow.id,
          eligibleAmountMinor: calc.eligibleAmountMinor,
          approvedAmountMinor,
          overrideUsed,
          method: input.dto.method,
        },
        reason: input.dto.overrideReason ?? input.dto.notes ?? null,
        ipAddress: input.ipAddress,
      });

      return this.mapRefundRowInTx(tx, input.tenantId, inserted);
    });
  }

  async approveRefund(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    refundId: string;
    dto: ApproveRefundDto;
    ipAddress: string | null;
  }): Promise<RefundDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [refund] = await tx
        .select()
        .from(refunds)
        .where(and(eq(refunds.tenantId, input.tenantId), eq(refunds.id, input.refundId)))
        .for('update');

      if (!refund) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Refund not found.');
      }

      if (refund.requestedBy === input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'MAKER_CHECKER_VIOLATION: The same actor cannot request and approve a refund.',
        );
      }

      if (refund.status !== 'PENDING_APPROVAL') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot approve refund in status ${refund.status}.`,
        );
      }

      const [updated] = await tx
        .update(refunds)
        .set({
          status: 'APPROVED',
          approvedBy: input.principal.userId,
          updatedAt: new Date(),
        })
        .where(eq(refunds.id, refund.id))
        .returning();

      if (
        !input.principal.isPlatformStaff ||
        input.principal.effectivePermissions.has('portal.approvals.decide')
      ) {
        await tx
          .update(clientApprovals)
          .set({
            status: 'APPROVED',
            decisionBy: input.principal.userId,
            decisionAt: new Date(),
            decisionReason: input.dto.notes ?? 'Approved via refund review',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(clientApprovals.tenantId, input.tenantId),
              eq(clientApprovals.entityType, 'refund'),
              eq(clientApprovals.entityId, refund.id),
              eq(clientApprovals.status, 'PENDING'),
            ),
          );
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'refunds.approved',
        entityType: 'refund',
        entityId: refund.id,
        beforeData: { status: refund.status },
        afterData: { status: 'APPROVED', approvedBy: input.principal.userId },
        reason: input.dto.notes ?? null,
        ipAddress: input.ipAddress,
      });

      return this.mapRefundRowInTx(tx, input.tenantId, updated ?? refund);
    });
  }

  async executeRefund(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    refundId: string;
    dto: ExecuteRefundDto;
    ipAddress: string | null;
  }): Promise<RefundDto> {
    if (
      input.dto.providerReference !== undefined &&
      input.dto.providerReference.trim().length > 0 &&
      input.dto.providerReference.trim().length < 3
    ) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid payout providerReference.');
    }

    const dto = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [refund] = await tx
        .select()
        .from(refunds)
        .where(and(eq(refunds.tenantId, input.tenantId), eq(refunds.id, input.refundId)))
        .for('update');

      if (!refund) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Refund not found.');
      }

      if (refund.requestedBy === input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'MAKER_CHECKER_VIOLATION: The refund requester cannot execute payout.',
        );
      }

      if (refund.status !== 'APPROVED' || !refund.approvedBy) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Refund must be APPROVED by an authorized reviewer before execution (current: ${refund.status}).`,
        );
      }

      if (refund.approvedBy === refund.requestedBy) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'MAKER_CHECKER_VIOLATION: Refund approval was not performed by a distinct user.',
        );
      }

      const [pendingApproval] = await tx
        .select({ id: clientApprovals.id })
        .from(clientApprovals)
        .where(
          and(
            eq(clientApprovals.tenantId, input.tenantId),
            eq(clientApprovals.entityType, 'refund'),
            eq(clientApprovals.entityId, refund.id),
            eq(clientApprovals.status, 'PENDING'),
          ),
        )
        .limit(1);

      if (pendingApproval) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'CLIENT_APPROVAL_REQUIRED: Client authorization is pending before executing this refund.',
        );
      }

      if (
        refund.method !== 'STORE_CREDIT' &&
        (!input.dto.providerReference || input.dto.providerReference.trim().length < 3)
      ) {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Payout providerReference (e.g. bKash/Nagad TxID or bank ref) is required for ${refund.method} refunds.`,
        );
      }

      const now = new Date();
      const [executed] = await tx
        .update(refunds)
        .set({
          status: 'COMPLETED',
          providerReference:
            refund.method === 'STORE_CREDIT'
              ? input.dto.providerReference?.trim() || `CREDIT-${refund.id.slice(0, 8)}`
              : input.dto.providerReference!.trim(),
          executedBy: input.principal.userId,
          executedAt: now,
          updatedAt: now,
        })
        .where(eq(refunds.id, refund.id))
        .returning();

      await tx
        .update(returnRequests)
        .set({ status: 'REFUNDED', updatedAt: now })
        .where(eq(returnRequests.id, refund.returnRequestId));

      await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'refund',
        aggregateId: refund.id,
        eventName: REALTIME_EVENTS.REFUNDS_EXECUTED,
        queueName: 'notifications',
        payload: {
          tenantId: input.tenantId,
          refundId: refund.id,
          returnRequestId: refund.returnRequestId,
          orderId: refund.orderId,
          approvedAmountMinor: refund.approvedAmountMinor,
          method: refund.method,
        },
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'refunds.executed',
        entityType: 'refund',
        entityId: refund.id,
        beforeData: { status: refund.status },
        afterData: {
          status: 'COMPLETED',
          approvedAmountMinor: refund.approvedAmountMinor,
          providerReference: executed?.providerReference ?? null,
        },
        reason: input.dto.notes ?? null,
        ipAddress: input.ipAddress,
      });

      return this.mapRefundRowInTx(tx, input.tenantId, executed ?? refund);
    });

    await this.realtimeEmitter.emitToTenant(input.tenantId, REALTIME_EVENTS.REFUNDS_EXECUTED, {
      refund: dto,
    });
    return dto;
  }
}
