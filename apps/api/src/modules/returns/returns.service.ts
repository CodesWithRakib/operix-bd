import { Inject, Injectable } from '@nestjs/common';
import {
  computeRemainingReturnableQuantity,
  maskBdPhone,
  normalizeBdPhone,
  REALTIME_EVENTS,
  type ApprovalStatus,
  type CreateExchangeOrderDto,
  type CreateReturnDto,
  type DecideReturnDto,
  type ExchangeOrderDto,
  type OrderStatus,
  type PaymentMethod,
  type PermissionKey,
  type PresignAttachmentResponseDto,
  type PresignReturnEvidenceDto,
  type ReceivedCondition,
  type ReceiveReturnDto,
  type ReturnApprovalDto,
  type ReturnDetailDto,
  type ReturnEvidenceDto,
  type ReturnItemDto,
  type ReturnRequestType,
  type ReturnsQueryDto,
  type ReturnStatus,
  type ReturnSummaryDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  clientApprovals,
  customers,
  exchangeOrders,
  orderItems,
  orders,
  orderStatusHistory,
  products,
  productVariants,
  refunds,
  returnApprovals,
  returnEvidences,
  returnItems,
  returnRequests,
  subscriptions,
  tenants,
  users,
  type StoredShippingAddressSnapshot,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { OrderPricingService } from '../orders/order-pricing.service.js';
import { UsageMeteringService } from '../subscriptions/usage-metering.service.js';
import { RefundCalculatorService } from './refund-calculator.service.js';
import { RefundsService } from './refunds.service.js';

const RETURNABLE_ORDER_STATUSES = new Set<OrderStatus>([
  'DELIVERED',
  'FAILED_DELIVERY',
  'RETURN_REQUESTED',
  'RETURNED',
]);

@Injectable()
export class ReturnsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(CatalogService) private readonly catalogService: CatalogService,
    @Inject(OrderPricingService) private readonly pricingService: OrderPricingService,
    @Inject(UsageMeteringService) private readonly usageMetering: UsageMeteringService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(RefundCalculatorService) private readonly refundCalculator: RefundCalculatorService,
    @Inject(RefundsService) private readonly refundsService: RefundsService,
  ) {}

  private getScope(principal: AuthenticatedPrincipal, permKey: PermissionKey) {
    return principal.effectivePermissions.get(permKey) ?? null;
  }

  private assertOrderScopeAccess(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
    orderRow: { assignedUserId: string | null; createdBy: string },
  ): void {
    const scope = this.getScope(principal, permKey);
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', `Missing permission ${permKey}.`);
    }
    if (scope === 'ASSIGNED' && orderRow.assignedUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Assigned scope denies access to orders not assigned to you.',
      );
    }
    if (scope === 'OWN' && orderRow.createdBy !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Own scope denies access to orders created by other users.',
      );
    }
  }

  async presignEvidence(input: {
    tenantId: string;
    dto: PresignReturnEvidenceDto;
  }): Promise<PresignAttachmentResponseDto> {
    return this.storageService.createPresignedUpload({
      tenantId: input.tenantId,
      fileName: input.dto.fileName,
      mimeType: input.dto.mimeType,
      sizeBytes: input.dto.sizeBytes,
      folder: 'returns',
    });
  }

  async listReturns(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: ReturnsQueryDto,
  ): Promise<PaginatedResult<ReturnSummaryDto>> {
    const scope = this.getScope(principal, 'returns.read');
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', 'Missing permission returns.read.');
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(returnRequests.tenantId, tenantId)];
      if (scope === 'ASSIGNED') {
        filters.push(eq(orders.assignedUserId, principal.userId));
      } else if (scope === 'OWN') {
        filters.push(eq(orders.createdBy, principal.userId));
      }
      if (query.status) {
        filters.push(eq(returnRequests.status, query.status));
      }
      if (query.requestType) {
        filters.push(eq(returnRequests.requestType, query.requestType));
      }
      if (query.orderId) {
        filters.push(eq(returnRequests.orderId, query.orderId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(returnRequests.returnNumber, pattern),
            ilike(orders.orderNumber, pattern),
            ilike(customers.displayName, pattern),
            ilike(returnRequests.reasonCode, pattern),
          )!,
        );
      }

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(returnRequests)
        .innerJoin(orders, eq(orders.id, returnRequests.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters));

      const total = Number(countRow?.total ?? 0);
      const offset = (query.page - 1) * query.limit;

      const orderExprs = resolveSortOrder(
        {
          returnNumber: returnRequests.returnNumber,
          orderNumber: orders.orderNumber,
          customerName: customers.displayName,
          requestType: returnRequests.requestType,
          status: returnRequests.status,
          createdAt: returnRequests.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(returnRequests.createdAt),
      );

      const rows = await tx
        .select({
          ret: returnRequests,
          orderNumber: orders.orderNumber,
          orderStatus: orders.status,
          customerName: customers.displayName,
          totalRequestedQty: sql<number>`COALESCE((SELECT SUM(ri.quantity_requested) FROM return_items ri WHERE ri.return_request_id = ${returnRequests.id}), 0)::int`,
        })
        .from(returnRequests)
        .innerJoin(orders, eq(orders.id, returnRequests.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.ret.id,
          tenantId: r.ret.tenantId,
          orderId: r.ret.orderId,
          orderNumber: r.orderNumber,
          orderStatus: r.orderStatus as OrderStatus,
          customerName: r.customerName,
          returnNumber: r.ret.returnNumber,
          requestType: r.ret.requestType as ReturnRequestType,
          reasonCode: r.ret.reasonCode,
          status: r.ret.status as ReturnStatus,
          receivedCondition: (r.ret.receivedCondition as ReceivedCondition) ?? null,
          totalRequestedQty: Number(r.totalRequestedQty ?? 0),
          createdAt: r.ret.createdAt.toISOString(),
          updatedAt: r.ret.updatedAt.toISOString(),
        })),
        {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      );
    });
  }

  async hydrateReturnDetailInTx(
    tx: OperixTx,
    principal: AuthenticatedPrincipal,
    tenantId: string,
    returnId: string,
  ): Promise<ReturnDetailDto> {
    const [row] = await tx
      .select({
        ret: returnRequests,
        orderRow: orders,
        customerName: customers.displayName,
        createdByName: users.fullName,
      })
      .from(returnRequests)
      .innerJoin(orders, eq(orders.id, returnRequests.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(users, eq(users.id, returnRequests.createdBy))
      .where(and(eq(returnRequests.tenantId, tenantId), eq(returnRequests.id, returnId)))
      .limit(1);

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
    }

    this.assertOrderScopeAccess(principal, 'returns.read', row.orderRow);

    const itemRows = await tx
      .select({
        retItem: returnItems,
        orderItem: orderItems,
      })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(
        and(eq(returnItems.tenantId, tenantId), eq(returnItems.returnRequestId, row.ret.id)),
      );

    const mappedItems: ReturnItemDto[] = itemRows.map((i) => ({
      id: i.retItem.id,
      returnRequestId: i.retItem.returnRequestId,
      orderItemId: i.retItem.orderItemId,
      productNameSnapshot: i.orderItem.productNameSnapshot,
      variantNameSnapshot: i.orderItem.variantNameSnapshot,
      skuSnapshot: i.orderItem.skuSnapshot,
      unitPriceMinor: i.orderItem.unitPriceMinor,
      orderedQuantity: i.orderItem.quantity,
      lineTotalMinor: i.orderItem.lineTotalMinor,
      quantityRequested: i.retItem.quantityRequested,
      quantityReceived: i.retItem.quantityReceived,
      restockApproved: i.retItem.restockApproved,
    }));

    const evidenceRows = await tx
      .select({
        ev: returnEvidences,
        uploadedByName: users.fullName,
      })
      .from(returnEvidences)
      .leftJoin(users, eq(users.id, returnEvidences.uploadedBy))
      .where(
        and(
          eq(returnEvidences.tenantId, tenantId),
          eq(returnEvidences.returnRequestId, row.ret.id),
        ),
      )
      .orderBy(asc(returnEvidences.createdAt));

    const mappedEvidences: ReturnEvidenceDto[] = [];
    for (const e of evidenceRows) {
      mappedEvidences.push({
        id: e.ev.id,
        returnRequestId: e.ev.returnRequestId,
        objectKey: e.ev.objectKey,
        mimeType: e.ev.mimeType,
        signedUrl: await this.storageService.createSignedDownloadUrl(e.ev.objectKey),
        uploadedBy: e.ev.uploadedBy,
        uploadedByName: e.uploadedByName ?? null,
        createdAt: e.ev.createdAt.toISOString(),
      });
    }

    const approvalRows = await tx
      .select({
        app: returnApprovals,
        decidedByName: users.fullName,
      })
      .from(returnApprovals)
      .leftJoin(users, eq(users.id, returnApprovals.decidedBy))
      .where(
        and(
          eq(returnApprovals.tenantId, tenantId),
          eq(returnApprovals.returnRequestId, row.ret.id),
        ),
      )
      .orderBy(asc(returnApprovals.decidedAt));

    const mappedApprovals: ReturnApprovalDto[] = approvalRows.map((a) => ({
      id: a.app.id,
      returnRequestId: a.app.returnRequestId,
      decision: a.app.decision as 'APPROVED' | 'REJECTED',
      decidedBy: a.app.decidedBy,
      decidedByName: a.decidedByName ?? null,
      comments: a.app.comments,
      decidedAt: a.app.decidedAt.toISOString(),
    }));

    const refundRows = await tx
      .select()
      .from(refunds)
      .where(and(eq(refunds.tenantId, tenantId), eq(refunds.returnRequestId, row.ret.id)))
      .orderBy(desc(refunds.createdAt));

    const mappedRefunds = [];
    for (const r of refundRows) {
      mappedRefunds.push(await this.refundsService.mapRefundRowInTx(tx, tenantId, r));
    }

    const exchRows = await tx
      .select({
        ex: exchangeOrders,
        replacementOrderNumber: orders.orderNumber,
        replacementOrderStatus: orders.status,
      })
      .from(exchangeOrders)
      .innerJoin(orders, eq(orders.id, exchangeOrders.replacementOrderId))
      .where(
        and(
          eq(exchangeOrders.tenantId, tenantId),
          eq(exchangeOrders.returnRequestId, row.ret.id),
        ),
      )
      .orderBy(desc(exchangeOrders.createdAt));

    const mappedExchanges: ExchangeOrderDto[] = exchRows.map((x) => ({
      id: x.ex.id,
      returnRequestId: x.ex.returnRequestId,
      replacementOrderId: x.ex.replacementOrderId,
      replacementOrderNumber: x.replacementOrderNumber,
      replacementOrderStatus: x.replacementOrderStatus as OrderStatus,
      priceDifferenceMinor: x.ex.priceDifferenceMinor,
      createdAt: x.ex.createdAt.toISOString(),
    }));

    const [retApproval] = await tx
      .select({ id: clientApprovals.id, status: clientApprovals.status })
      .from(clientApprovals)
      .where(
        and(
          eq(clientApprovals.tenantId, tenantId),
          eq(clientApprovals.entityType, 'return_request'),
          eq(clientApprovals.entityId, row.ret.id),
        ),
      )
      .orderBy(desc(clientApprovals.createdAt))
      .limit(1);

    const calc = await this.refundCalculator.calculateEligibleInTx(tx, {
      tenantId,
      returnRequestId: row.ret.id,
      includeDeliveryFee: false,
    });

    return {
      id: row.ret.id,
      tenantId: row.ret.tenantId,
      orderId: row.ret.orderId,
      orderNumber: row.orderRow.orderNumber,
      orderStatus: row.orderRow.status as OrderStatus,
      customerName: row.customerName,
      returnNumber: row.ret.returnNumber,
      requestType: row.ret.requestType as ReturnRequestType,
      reasonCode: row.ret.reasonCode,
      reasonDetails: row.ret.reasonDetails,
      status: row.ret.status as ReturnStatus,
      pickupShipmentId: row.ret.pickupShipmentId,
      receivedCondition: (row.ret.receivedCondition as ReceivedCondition) ?? null,
      receivedAt: row.ret.receivedAt?.toISOString() ?? null,
      totalRequestedQty: mappedItems.reduce((sum, item) => sum + item.quantityRequested, 0),
      createdBy: row.ret.createdBy,
      createdByName: row.createdByName ?? null,
      paymentMethod: row.orderRow.paymentMethod as PaymentMethod,
      orderTotalMinor: row.orderRow.totalMinor,
      deliveryFeeMinor: row.orderRow.deliveryFeeMinor,
      eligibleRefundMinor: calc.eligibleAmountMinor,
      pendingClientApprovalId: retApproval?.id ?? null,
      pendingClientApprovalStatus: (retApproval?.status as ApprovalStatus) ?? null,
      items: mappedItems,
      evidences: mappedEvidences,
      approvals: mappedApprovals,
      refunds: mappedRefunds,
      exchangeOrders: mappedExchanges,
      createdAt: row.ret.createdAt.toISOString(),
      updatedAt: row.ret.updatedAt.toISOString(),
    };
  }

  async getReturnDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    returnId: string,
  ): Promise<ReturnDetailDto> {
    return this.tenantDb.withTenant(tenantId, (tx) =>
      this.hydrateReturnDetailInTx(tx, principal, tenantId, returnId),
    );
  }

  async createReturn(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateReturnDto;
    ipAddress: string | null;
  }): Promise<ReturnDetailDto> {
    for (const ev of input.dto.evidences) {
      await this.storageService.validateUploadedAttachment({
        tenantId: input.tenantId,
        objectKey: ev.objectKey,
        declaredMimeType: ev.mimeType,
        folder: 'returns',
      });
    }

    const createdId = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.dto.orderId)))
        .for('update');

      if (!orderRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
      }
      this.assertOrderScopeAccess(input.principal, 'returns.create', orderRow);

      if (!RETURNABLE_ORDER_STATUSES.has(orderRow.status as OrderStatus)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot initiate return for order in status ${orderRow.status}.`,
        );
      }

      const oItems = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.tenantId, input.tenantId), eq(orderItems.orderId, orderRow.id)));
      const oItemMap = new Map(oItems.map((i) => [i.id, i]));

      const prevReturns = await tx
        .select({
          orderItemId: returnItems.orderItemId,
          qty: returnItems.quantityRequested,
        })
        .from(returnItems)
        .innerJoin(returnRequests, eq(returnRequests.id, returnItems.returnRequestId))
        .where(
          and(
            eq(returnRequests.tenantId, input.tenantId),
            eq(returnRequests.orderId, orderRow.id),
            ne(returnRequests.status, 'REJECTED'),
            ne(returnRequests.status, 'CANCELLED'),
          ),
        );

      const alreadyReturnedByItem = new Map<string, number>();
      for (const pr of prevReturns) {
        alreadyReturnedByItem.set(
          pr.orderItemId,
          (alreadyReturnedByItem.get(pr.orderItemId) ?? 0) + pr.qty,
        );
      }

      const seenItemIds = new Set<string>();
      for (const reqItem of input.dto.items) {
        if (seenItemIds.has(reqItem.orderItemId)) {
          throw new DomainException('VALIDATION_ERROR', 'Duplicate orderItemId in return request.');
        }
        seenItemIds.add(reqItem.orderItemId);

        const oi = oItemMap.get(reqItem.orderItemId);
        if (!oi) {
          throw new DomainException(
            'RESOURCE_NOT_FOUND',
            `Order item ${reqItem.orderItemId} does not belong to order ${orderRow.orderNumber}.`,
          );
        }
        const remaining = computeRemainingReturnableQuantity(
          oi.quantity,
          alreadyReturnedByItem.get(oi.id) ?? 0,
        );
        if (reqItem.quantityRequested > remaining) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Requested return quantity (${reqItem.quantityRequested}) exceeds remaining returnable quantity (${remaining}) for SKU ${oi.skuSnapshot}.`,
          );
        }
      }

      const [updatedTenant] = await tx
        .update(tenants)
        .set({
          returnSeqCounter: sql`${tenants.returnSeqCounter} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, input.tenantId))
        .returning({ returnSeqCounter: tenants.returnSeqCounter });

      if (!updatedTenant) {
        throw new Error('Failed advancing return sequence counter');
      }

      const returnNumber = `RET-${new Date().getUTCFullYear()}-${String(updatedTenant.returnSeqCounter).padStart(6, '0')}`;

      const [insertedRet] = await tx
        .insert(returnRequests)
        .values({
          tenantId: input.tenantId,
          orderId: orderRow.id,
          returnNumber,
          requestType: input.dto.requestType,
          reasonCode: input.dto.reasonCode,
          reasonDetails: input.dto.reasonDetails ?? null,
          status: 'REQUESTED',
          createdBy: input.principal.userId,
        })
        .returning();

      if (!insertedRet) {
        throw new Error('Failed inserting return request');
      }

      await tx.insert(returnItems).values(
        input.dto.items.map((item) => ({
          tenantId: input.tenantId,
          returnRequestId: insertedRet.id,
          orderItemId: item.orderItemId,
          quantityRequested: item.quantityRequested,
          restockApproved: false,
        })),
      );

      if (input.dto.evidences.length > 0) {
        await tx.insert(returnEvidences).values(
          input.dto.evidences.map((ev) => ({
            tenantId: input.tenantId,
            returnRequestId: insertedRet.id,
            objectKey: ev.objectKey,
            mimeType: ev.mimeType,
            uploadedBy: input.principal.userId,
          })),
        );
      }

      if (orderRow.status === 'DELIVERED' || orderRow.status === 'FAILED_DELIVERY') {
        await tx
          .update(orders)
          .set({ status: 'RETURN_REQUESTED', updatedAt: new Date() })
          .where(eq(orders.id, orderRow.id));

        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: orderRow.id,
          fromStatus: orderRow.status,
          toStatus: 'RETURN_REQUESTED',
          changedBy: input.principal.userId,
          reason: `Return ${returnNumber} initiated (${input.dto.reasonCode})`,
        });
      }

      await tx.insert(clientApprovals).values({
        tenantId: input.tenantId,
        approvalType: 'RETURN_REVIEW',
        entityType: 'return_request',
        entityId: insertedRet.id,
        requestedBy: input.principal.userId,
        status: 'PENDING',
        payloadSnapshot: {
          returnNumber,
          orderNumber: orderRow.orderNumber,
          requestType: input.dto.requestType,
          reasonCode: input.dto.reasonCode,
        },
      });

      await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'return_request',
        aggregateId: insertedRet.id,
        eventName: REALTIME_EVENTS.RETURNS_REQUESTED,
        queueName: 'notifications',
        payload: {
          tenantId: input.tenantId,
          returnRequestId: insertedRet.id,
          returnNumber,
          orderId: orderRow.id,
          orderNumber: orderRow.orderNumber,
        },
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'returns.created',
        entityType: 'return_request',
        entityId: insertedRet.id,
        afterData: {
          returnNumber,
          orderId: orderRow.id,
          requestType: input.dto.requestType,
          evidenceCount: input.dto.evidences.length,
        },
        ipAddress: input.ipAddress,
      });

      return insertedRet.id;
    });

    const detail = await this.getReturnDetail(input.principal, input.tenantId, createdId);
    await this.realtimeEmitter.emitToTenant(input.tenantId, REALTIME_EVENTS.RETURNS_REQUESTED, {
      returnRequest: detail,
    });
    return detail;
  }

  async decideReturn(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    returnId: string;
    decision: 'APPROVED' | 'REJECTED';
    dto: DecideReturnDto;
    ipAddress: string | null;
  }): Promise<ReturnDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [ret] = await tx
        .select()
        .from(returnRequests)
        .where(
          and(eq(returnRequests.tenantId, input.tenantId), eq(returnRequests.id, input.returnId)),
        )
        .for('update');

      if (!ret) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
      }
      if (ret.status !== 'REQUESTED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Return ${ret.returnNumber} is in status ${ret.status}; only REQUESTED returns can be approved or rejected.`,
        );
      }

      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, ret.orderId))
        .for('update');

      const nextStatus: ReturnStatus = input.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
      await tx
        .update(returnRequests)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(returnRequests.id, ret.id));

      await tx.insert(returnApprovals).values({
        tenantId: input.tenantId,
        returnRequestId: ret.id,
        decision: input.decision,
        decidedBy: input.principal.userId,
        comments: input.dto.comments ?? null,
      });

      await tx
        .update(clientApprovals)
        .set({
          status: input.decision,
          decisionBy: input.principal.userId,
          decisionAt: new Date(),
          decisionReason: input.dto.comments ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(clientApprovals.tenantId, input.tenantId),
            eq(clientApprovals.entityType, 'return_request'),
            eq(clientApprovals.entityId, ret.id),
            eq(clientApprovals.status, 'PENDING'),
          ),
        );

      if (input.decision === 'REJECTED' && orderRow && orderRow.status === 'RETURN_REQUESTED') {
        await tx
          .update(orders)
          .set({ status: 'DELIVERED', updatedAt: new Date() })
          .where(eq(orders.id, orderRow.id));

        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: orderRow.id,
          fromStatus: 'RETURN_REQUESTED',
          toStatus: 'DELIVERED',
          changedBy: input.principal.userId,
          reason: `Return ${ret.returnNumber} rejected: ${input.dto.comments ?? 'Rejected'}`,
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'returns.decided',
        entityType: 'return_request',
        entityId: ret.id,
        beforeData: { status: ret.status },
        afterData: { status: nextStatus, decision: input.decision },
        reason: input.dto.comments ?? null,
        ipAddress: input.ipAddress,
      });
    });

    return this.getReturnDetail(input.principal, input.tenantId, input.returnId);
  }

  async receiveReturn(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    returnId: string;
    dto: ReceiveReturnDto;
    ipAddress: string | null;
  }): Promise<ReturnDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [ret] = await tx
        .select()
        .from(returnRequests)
        .where(
          and(eq(returnRequests.tenantId, input.tenantId), eq(returnRequests.id, input.returnId)),
        )
        .for('update');

      if (!ret) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
      }

      if (ret.status !== 'APPROVED' && ret.status !== 'PICKUP_BOOKED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Return must be APPROVED or PICKUP_BOOKED before receiving at warehouse (current: ${ret.status}).`,
        );
      }

      const dbItems = await tx
        .select({
          retItem: returnItems,
          variantId: orderItems.variantId,
          skuSnapshot: orderItems.skuSnapshot,
        })
        .from(returnItems)
        .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
        .where(and(eq(returnItems.tenantId, input.tenantId), eq(returnItems.returnRequestId, ret.id)));

      const dbItemMap = new Map(dbItems.map((i) => [i.retItem.id, i]));

      for (const recItem of input.dto.items) {
        const found = dbItemMap.get(recItem.returnItemId);
        if (!found) {
          throw new DomainException(
            'RESOURCE_NOT_FOUND',
            `Return item ${recItem.returnItemId} not found on this return request.`,
          );
        }
        if (recItem.quantityReceived > found.retItem.quantityRequested) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Received quantity (${recItem.quantityReceived}) cannot exceed requested (${found.retItem.quantityRequested}) for SKU ${found.skuSnapshot}.`,
          );
        }

        await tx
          .update(returnItems)
          .set({
            quantityReceived: recItem.quantityReceived,
            restockApproved: recItem.restockApproved,
          })
          .where(eq(returnItems.id, found.retItem.id));

        if (recItem.restockApproved && recItem.quantityReceived > 0 && found.variantId) {
          await this.catalogService.adjustStockInTx(tx, {
            tenantId: input.tenantId,
            variantId: found.variantId,
            quantityDelta: recItem.quantityReceived,
            movementType: 'RETURN_RESTOCK',
            referenceType: 'return_request',
            referenceId: ret.id,
            reason:
              input.dto.notes?.trim() ||
              `Restocked ${recItem.quantityReceived}x ${found.skuSnapshot} from ${ret.returnNumber}`,
            actorUserId: input.principal.userId,
            writeAudit: false,
          });
        }
      }

      const now = new Date();
      await tx
        .update(returnRequests)
        .set({
          status: 'INSPECTED',
          receivedCondition: input.dto.receivedCondition,
          receivedAt: now,
          updatedAt: now,
        })
        .where(eq(returnRequests.id, ret.id));

      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, ret.orderId))
        .for('update');

      if (orderRow && orderRow.status !== 'RETURNED' && orderRow.status !== 'CANCELLED') {
        await tx
          .update(orders)
          .set({ status: 'RETURNED', updatedAt: now })
          .where(eq(orders.id, orderRow.id));

        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: orderRow.id,
          fromStatus: orderRow.status,
          toStatus: 'RETURNED',
          changedBy: input.principal.userId,
          reason: `Return ${ret.returnNumber} received & inspected (${input.dto.receivedCondition})`,
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'returns.received',
        entityType: 'return_request',
        entityId: ret.id,
        beforeData: { status: ret.status },
        afterData: {
          status: 'INSPECTED',
          receivedCondition: input.dto.receivedCondition,
          restockedItems: input.dto.items.filter((x) => x.restockApproved && x.quantityReceived > 0)
            .length,
        },
        reason: input.dto.notes ?? null,
        ipAddress: input.ipAddress,
      });
    });

    return this.getReturnDetail(input.principal, input.tenantId, input.returnId);
  }

  async createExchangeOrder(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    returnId: string;
    dto: CreateExchangeOrderDto;
    ipAddress: string | null;
  }): Promise<{ returnRequest: ReturnDetailDto; exchangeOrder: ExchangeOrderDto }> {
    const exchangeRecord = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [ret] = await tx
        .select()
        .from(returnRequests)
        .where(
          and(eq(returnRequests.tenantId, input.tenantId), eq(returnRequests.id, input.returnId)),
        )
        .for('update');

      if (!ret) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
      }

      if (
        ret.status !== 'APPROVED' &&
        ret.status !== 'PICKUP_BOOKED' &&
        ret.status !== 'RECEIVED' &&
        ret.status !== 'INSPECTED'
      ) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Exchange order can only be created once return is approved or received (current: ${ret.status}).`,
        );
      }

      const [origOrder] = await tx.select().from(orders).where(eq(orders.id, ret.orderId)).limit(1);
      if (!origOrder) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Original order not found.');
      }

      const retCalc = await this.refundCalculator.calculateEligibleInTx(tx, {
        tenantId: input.tenantId,
        returnRequestId: ret.id,
        includeDeliveryFee: false,
      });

      const variantIds = Array.from(
        new Set(input.dto.replacementItems.map((i) => i.productVariantId)),
      );
      const variants = await tx
        .select({ variant: productVariants, productName: products.name })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(
          and(eq(productVariants.tenantId, input.tenantId), inArray(productVariants.id, variantIds)),
        );
      const variantMap = new Map(variants.map((v) => [v.variant.id, v]));

      const qtyByVariant = new Map<string, number>();
      for (const item of input.dto.replacementItems) {
        if (!variantMap.has(item.productVariantId)) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Replacement product variant not found.');
        }
        qtyByVariant.set(
          item.productVariantId,
          (qtyByVariant.get(item.productVariantId) ?? 0) + item.quantity,
        );
      }

      const pricing = this.pricingService.computeOrderTotals({
        items: Array.from(qtyByVariant.entries()).map(([vid, quantity]) => ({
          productVariantId: vid,
          unitPriceMinor: variantMap.get(vid)!.variant.sellingPriceMinor,
          quantity,
        })),
        discountMinor: 0,
        deliveryFeeMinor: input.dto.deliveryFeeMinor,
        paymentMethod: origOrder.paymentMethod as PaymentMethod,
      });

      const priceDifferenceMinor = pricing.totalMinor - retCalc.eligibleAmountMinor;
      const replacementCodMinor =
        priceDifferenceMinor > 0 ? priceDifferenceMinor : 0;

      const [updatedTenant] = await tx
        .update(tenants)
        .set({
          orderSeqCounter: sql`${tenants.orderSeqCounter} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, input.tenantId))
        .returning({ orderSeqCounter: tenants.orderSeqCounter });

      if (!updatedTenant) {
        throw new Error('Failed advancing order sequence for exchange');
      }

      const orderNumber = `OPX-${new Date().getUTCFullYear()}-${String(updatedTenant.orderSeqCounter).padStart(6, '0')}`;

      let snap: StoredShippingAddressSnapshot = origOrder.shippingAddressSnapshot;
      if (input.dto.shippingAddress) {
        const phoneNorm = normalizeBdPhone(input.dto.shippingAddress.phone);
        snap = {
          recipientName: input.dto.shippingAddress.recipientName,
          phoneMasked: maskBdPhone(phoneNorm),
          phoneEncrypted: this.aes.encrypt(phoneNorm, 'pii'),
          district: input.dto.shippingAddress.district,
          area: input.dto.shippingAddress.area,
          addressLineEncrypted: this.aes.encrypt(input.dto.shippingAddress.addressLine, 'pii'),
        };
      }

      const [replacementOrder] = await tx
        .insert(orders)
        .values({
          tenantId: input.tenantId,
          orderNumber,
          customerId: origOrder.customerId,
          status: 'READY_TO_SHIP',
          paymentMethod: origOrder.paymentMethod,
          subtotalMinor: pricing.subtotalMinor,
          discountMinor: 0,
          deliveryFeeMinor: pricing.deliveryFeeMinor,
          totalMinor: pricing.totalMinor,
          codCollectibleMinor: replacementCodMinor,
          currency: 'BDT',
          shippingAddressSnapshot: snap,
          assignedUserId: origOrder.assignedUserId ?? input.principal.userId,
          notes: input.dto.notes ?? `Exchange replacement for ${ret.returnNumber}`,
          createdBy: input.principal.userId,
          confirmedAt: new Date(),
        })
        .returning();

      if (!replacementOrder) {
        throw new Error('Failed inserting replacement order');
      }

      await tx.insert(orderItems).values(
        pricing.lineTotals.map((lt) => {
          const found = variantMap.get(lt.productVariantId)!;
          return {
            tenantId: input.tenantId,
            orderId: replacementOrder.id,
            productId: found.variant.productId,
            variantId: found.variant.id,
            productNameSnapshot: found.productName,
            variantNameSnapshot: found.variant.variantName,
            skuSnapshot: found.variant.sku,
            unitPriceMinor: lt.unitPriceMinor,
            quantity: lt.quantity,
            lineTotalMinor: lt.lineTotalMinor,
          };
        }),
      );

      for (const lt of pricing.lineTotals) {
        await this.catalogService.adjustStockInTx(tx, {
          tenantId: input.tenantId,
          variantId: lt.productVariantId,
          quantityDelta: -lt.quantity,
          movementType: 'ORDER_RESERVE',
          referenceType: 'order',
          referenceId: replacementOrder.id,
          reason: `Reserved for exchange order ${orderNumber} (${ret.returnNumber})`,
          actorUserId: input.principal.userId,
          writeAudit: false,
        });
      }

      await tx.insert(orderStatusHistory).values({
        tenantId: input.tenantId,
        orderId: replacementOrder.id,
        fromStatus: null,
        toStatus: 'READY_TO_SHIP',
        changedBy: input.principal.userId,
        reason: `Replacement order created for ${ret.returnNumber}`,
      });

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
          metricKey: 'ORDERS',
          sourceEntityType: 'order',
          sourceEntityId: replacementOrder.id,
          quantity: 1,
        });
      }

      const [exRow] = await tx
        .insert(exchangeOrders)
        .values({
          tenantId: input.tenantId,
          returnRequestId: ret.id,
          replacementOrderId: replacementOrder.id,
          priceDifferenceMinor,
        })
        .returning();

      if (!exRow) {
        throw new Error('Failed inserting exchange order link');
      }

      await tx
        .update(returnRequests)
        .set({ status: 'EXCHANGED', updatedAt: new Date() })
        .where(eq(returnRequests.id, ret.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'returns.exchange_created',
        entityType: 'return_request',
        entityId: ret.id,
        afterData: {
          replacementOrderId: replacementOrder.id,
          replacementOrderNumber: replacementOrder.orderNumber,
          priceDifferenceMinor,
        },
        ipAddress: input.ipAddress,
      });

      return {
        id: exRow.id,
        returnRequestId: ret.id,
        replacementOrderId: replacementOrder.id,
        replacementOrderNumber: replacementOrder.orderNumber,
        replacementOrderStatus: 'READY_TO_SHIP' as OrderStatus,
        priceDifferenceMinor,
        createdAt: exRow.createdAt.toISOString(),
      };
    });

    const returnRequest = await this.getReturnDetail(
      input.principal,
      input.tenantId,
      input.returnId,
    );
    return { returnRequest, exchangeOrder: exchangeRecord };
  }
}
