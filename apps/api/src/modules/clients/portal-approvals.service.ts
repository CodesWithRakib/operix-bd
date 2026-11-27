import { Inject, Injectable } from '@nestjs/common';
import {
  REALTIME_EVENTS,
  type ClientApprovalDto,
  type DecideApprovalDto,
  type DecideApprovalResponseDto,
  type OrderStatus,
  type PortalApprovalsQueryDto,
  type PortalApprovalsSummaryDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  clientApprovals,
  refunds,
  tenantSettings,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { OrdersService } from '../orders/orders.service.js';
import { ReturnsService } from '../returns/returns.service.js';

@Injectable()
export class PortalApprovalsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(ReturnsService) private readonly returnsService: ReturnsService,
  ) {}

  private async hydrateApprovalsInTx(
    tx: OperixTx,
    rows: Array<typeof clientApprovals.$inferSelect>,
  ): Promise<ClientApprovalDto[]> {
    if (rows.length === 0) return [];
    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.requestedBy, r.decisionBy])
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const userRows =
      userIds.length > 0
        ? await tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : [];
    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      approvalType: row.approvalType,
      entityType: row.entityType,
      entityId: row.entityId,
      requestedBy: row.requestedBy,
      requestedByName: userMap.get(row.requestedBy) ?? null,
      status: row.status,
      decisionBy: row.decisionBy,
      decisionByName: row.decisionBy ? (userMap.get(row.decisionBy) ?? null) : null,
      decisionAt: row.decisionAt?.toISOString() ?? null,
      decisionReason: row.decisionReason,
      payloadSnapshot: row.payloadSnapshot ?? {},
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async getSummary(tenantId: string): Promise<PortalApprovalsSummaryDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const grouped = await tx
        .select({
          status: clientApprovals.status,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(clientApprovals)
        .where(eq(clientApprovals.tenantId, tenantId))
        .groupBy(clientApprovals.status);

      let pendingCount = 0;
      let approvedCount = 0;
      let rejectedCount = 0;
      for (const row of grouped) {
        if (row.status === 'PENDING') pendingCount = Number(row.cnt);
        if (row.status === 'APPROVED') approvedCount = Number(row.cnt);
        if (row.status === 'REJECTED') rejectedCount = Number(row.cnt);
      }
      return { pendingCount, approvedCount, rejectedCount };
    });
  }

  async listApprovals(
    tenantId: string,
    query: PortalApprovalsQueryDto,
  ): Promise<PaginatedResult<ClientApprovalDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(clientApprovals.tenantId, tenantId)];
      if (query.status) {
        filters.push(eq(clientApprovals.status, query.status));
      }
      if (query.approvalType) {
        filters.push(eq(clientApprovals.approvalType, query.approvalType));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(clientApprovals.approvalType, pattern),
            ilike(clientApprovals.entityType, pattern),
            ilike(clientApprovals.decisionReason, pattern),
          )!,
        );
      }
      const whereClause = and(...filters);

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(clientApprovals)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          approvalType: clientApprovals.approvalType,
          entityType: clientApprovals.entityType,
          status: clientApprovals.status,
          decisionAt: clientApprovals.decisionAt,
          createdAt: clientApprovals.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        sql`CASE WHEN ${clientApprovals.status} = 'PENDING' THEN 0 ELSE 1 END`,
        desc(clientApprovals.createdAt),
      );

      const rows = await tx
        .select()
        .from(clientApprovals)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateApprovalsInTx(tx, rows);
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  async decideApproval(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    approvalId: string;
    dto: DecideApprovalDto;
    ipAddress: string | null;
  }): Promise<DecideApprovalResponseDto> {
    const precheck = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(clientApprovals)
        .where(
          and(
            eq(clientApprovals.tenantId, input.tenantId),
            eq(clientApprovals.id, input.approvalId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Client approval request not found.');
      }
      if (row.status !== 'PENDING') {
        throw new DomainException(
          'APPROVAL_ALREADY_PROCESSED',
          `Approval request has already been decided (${row.status}).`,
        );
      }
      if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
        await tx
          .update(clientApprovals)
          .set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(clientApprovals.id, row.id));
        throw new DomainException(
          'APPROVAL_ALREADY_PROCESSED',
          'Approval request has expired before a decision was recorded.',
        );
      }
      return row;
    });

    let downstreamStatus: string | null = null;

    if (precheck.approvalType === 'HIGH_VALUE_CANCEL' && precheck.entityType === 'order') {
      const updatedOrder = await this.ordersService.approveCancel({
        principal: input.principal,
        tenantId: input.tenantId,
        orderId: precheck.entityId,
        dto: {
          decision: input.dto.decision,
          reason: input.dto.reason,
        },
        ipAddress: input.ipAddress,
      });
      downstreamStatus = updatedOrder.status as OrderStatus;
    } else if (
      precheck.approvalType === 'RETURN_REVIEW' &&
      precheck.entityType === 'return_request'
    ) {
      const updatedReturn = await this.returnsService.decideReturn({
        principal: input.principal,
        tenantId: input.tenantId,
        returnId: precheck.entityId,
        decision: input.dto.decision,
        dto: {
          comments: input.dto.reason,
        },
        ipAddress: input.ipAddress,
      });
      downstreamStatus = updatedReturn.status;
    }

    const result = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [locked] = await tx
        .select()
        .from(clientApprovals)
        .where(
          and(
            eq(clientApprovals.tenantId, input.tenantId),
            eq(clientApprovals.id, input.approvalId),
          ),
        )
        .for('update');

      if (!locked) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Client approval request not found.');
      }

      const alreadySyncedByDelegatedService =
        (locked.approvalType === 'HIGH_VALUE_CANCEL' && locked.entityType === 'order') ||
        (locked.approvalType === 'RETURN_REVIEW' && locked.entityType === 'return_request');

      if (locked.status !== 'PENDING' && !alreadySyncedByDelegatedService) {
        throw new DomainException(
          'APPROVAL_ALREADY_PROCESSED',
          `Approval request has already been decided (${locked.status}).`,
        );
      }

      let finalRow = locked;
      const now = new Date();

      if (locked.status === 'PENDING') {
        if (locked.approvalType === 'REFUND_EXECUTION' && locked.entityType === 'refund') {
          const [refundRow] = await tx
            .select()
            .from(refunds)
            .where(and(eq(refunds.tenantId, input.tenantId), eq(refunds.id, locked.entityId)))
            .for('update');

          if (refundRow && refundRow.status === 'PENDING_APPROVAL') {
            if (input.dto.decision === 'APPROVED') {
              const canMarkRefundApproved = refundRow.requestedBy !== input.principal.userId;
              if (canMarkRefundApproved) {
                await tx
                  .update(refunds)
                  .set({
                    status: 'APPROVED',
                    approvedBy: input.principal.userId,
                    updatedAt: now,
                  })
                  .where(eq(refunds.id, refundRow.id));
                downstreamStatus = 'APPROVED';
              } else {
                downstreamStatus = refundRow.status;
              }
            } else {
              await tx
                .update(refunds)
                .set({
                  status: 'REJECTED',
                  updatedAt: now,
                })
                .where(eq(refunds.id, refundRow.id));
              downstreamStatus = 'REJECTED';
            }
          }
        } else if (
          locked.approvalType === 'AI_ENABLE' &&
          locked.entityType === 'tenant_settings'
        ) {
          await tx
            .update(tenantSettings)
            .set({
              aiEnabled: input.dto.decision === 'APPROVED',
              updatedBy: input.principal.userId,
              updatedAt: now,
            })
            .where(
              and(
                eq(tenantSettings.tenantId, input.tenantId),
                eq(tenantSettings.id, locked.entityId),
              ),
            );
          downstreamStatus = input.dto.decision === 'APPROVED' ? 'AI_ENABLED' : 'AI_DISABLED';
        }

        const [updated] = await tx
          .update(clientApprovals)
          .set({
            status: input.dto.decision,
            decisionBy: input.principal.userId,
            decisionAt: now,
            decisionReason: input.dto.reason,
            updatedAt: now,
          })
          .where(eq(clientApprovals.id, locked.id))
          .returning();
        if (updated) {
          finalRow = updated;
        }
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'portal.approval_decided',
        entityType: 'client_approval',
        entityId: finalRow.id,
        beforeData: { status: 'PENDING' },
        afterData: {
          status: finalRow.status,
          approvalType: finalRow.approvalType,
          downstreamEntityType: finalRow.entityType,
          downstreamEntityStatus: downstreamStatus,
        },
        reason: input.dto.reason,
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'client_approval',
        aggregateId: finalRow.id,
        eventName: REALTIME_EVENTS.PORTAL_APPROVAL_UPDATED,
        queueName: 'notifications',
        payload: {
          tenantId: input.tenantId,
          approvalId: finalRow.id,
          approvalType: finalRow.approvalType,
          entityType: finalRow.entityType,
          entityId: finalRow.entityId,
          decision: finalRow.status,
        },
      });

      const [hydrated] = await this.hydrateApprovalsInTx(tx, [finalRow]);
      if (!hydrated) {
        throw new Error('Failed hydrating approval response');
      }

      return { approval: hydrated, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(result.outboxId);
    await this.realtimeEmitter.emitToTenant(input.tenantId, REALTIME_EVENTS.PORTAL_APPROVAL_UPDATED, {
      tenantId: input.tenantId,
      approval: result.approval,
      downstreamEntityStatus: downstreamStatus,
    });

    return {
      approval: result.approval,
      downstreamEntityType: result.approval.entityType,
      downstreamEntityStatus: downstreamStatus,
    };
  }
}
