import { Inject, Injectable } from '@nestjs/common';
import { ORDER_DUPLICATE_WINDOW_HOURS } from '@operix/config';
import {
  formatBdtMinor,
  maskBdPhone,
  normalizeBdPhone,
  serializeCsvRows,
  type AddOrderNoteDto,
  type ApproveCancelOrderDto,
  type CancelOrderRequestDto,
  type CancelOrderResponseDto,
  type ChannelType,
  type CourierProviderCode,
  type CreateOrderDto,
  type DeliveryStatus,
  type MessageDirection,
  type MessageSenderType,
  type MessageType,
  type OrderDetailDto,
  type OrderItemSnapshotDto,
  type OrderNoteDto,
  type OrderReturnSummaryDto,
  type OrderShipmentSummaryDto,
  type OrdersQueryDto,
  type OrderStatus,
  type OrderStatusHistoryDto,
  type OrderSummaryDto,
  type PaymentMethod,
  type PermissionKey,
  type ReturnRequestType,
  type ReturnStatus,
  type ShipmentStatus,
  type TransitionOrderStatusDto,
  type UpdateOrderDto,
} from '@operix/contracts';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  channelConnections,
  clientApprovals,
  conversations,
  courierProviders,
  customers,
  messages,
  orderItems,
  orderNotes,
  orderStatusHistory,
  orders,
  products,
  productVariants,
  returnRequests,
  shipments,
  subscriptions,
  tenants,
  tenantSettings,
  users,
  type StoredShippingAddressSnapshot,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { UsageMeteringService } from '../subscriptions/usage-metering.service.js';
import { VerificationLifecycleService } from '../verification/verification-lifecycle.service.js';
import { OrderPricingService } from './order-pricing.service.js';
import {
  assertValidOrderTransition,
  listAllowedOrderTransitions,
} from './order-state-machine.js';

const NON_EDITABLE_ORDER_STATUSES = new Set<OrderStatus>([
  'READY_TO_SHIP',
  'COURIER_BOOKED',
  'IN_TRANSIT',
  'DELIVERED',
  'FAILED_DELIVERY',
  'RETURN_REQUESTED',
  'RETURNED',
  'CANCELLED',
]);

const NON_DIRECT_CANCELLABLE_STATUSES = new Set<OrderStatus>([
  'COURIER_BOOKED',
  'IN_TRANSIT',
  'DELIVERED',
  'FAILED_DELIVERY',
  'RETURN_REQUESTED',
  'RETURNED',
  'CANCELLED',
]);

@Injectable()
export class OrdersService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(CatalogService) private readonly catalogService: CatalogService,
    @Inject(OrderPricingService) private readonly pricingService: OrderPricingService,
    @Inject(UsageMeteringService) private readonly usageMetering: UsageMeteringService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(VerificationLifecycleService)
    private readonly verificationLifecycle: VerificationLifecycleService,
  ) {}

  async getOrderStatusInTx(
    tx: OperixTx,
    tenantId: string,
    orderId: string,
  ): Promise<OrderStatus> {
    const [row] = await tx
      .select({ status: orders.status })
      .from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId)))
      .limit(1);
    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
    }
    return row.status as OrderStatus;
  }

  async confirmAndReadyToShipInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      orderId: string;
      actorUserId: string;
      reason: string;
      ipAddress: string | null;
    },
  ): Promise<OrderStatus> {
    const [existing] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
      .for('update');

    if (!existing) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
    }

    const fromStatus = existing.status as OrderStatus;
    const now = new Date();
    if (fromStatus === 'CONFIRMED') {
      assertValidOrderTransition('CONFIRMED', 'READY_TO_SHIP');
      await tx.insert(orderStatusHistory).values({
        tenantId: input.tenantId,
        orderId: existing.id,
        fromStatus: 'CONFIRMED',
        toStatus: 'READY_TO_SHIP',
        changedBy: input.actorUserId,
        reason: input.reason,
      });
    } else {
      assertValidOrderTransition(fromStatus, 'CONFIRMED');
      assertValidOrderTransition('CONFIRMED', 'READY_TO_SHIP');
      await tx.insert(orderStatusHistory).values([
        {
          tenantId: input.tenantId,
          orderId: existing.id,
          fromStatus,
          toStatus: 'CONFIRMED',
          changedBy: input.actorUserId,
          reason: input.reason,
        },
        {
          tenantId: input.tenantId,
          orderId: existing.id,
          fromStatus: 'CONFIRMED',
          toStatus: 'READY_TO_SHIP',
          changedBy: input.actorUserId,
          reason: 'COD verification confirmed; moved to Ready-to-Ship queue',
        },
      ]);
    }

    await tx
      .update(orders)
      .set({
        status: 'READY_TO_SHIP',
        confirmedAt: existing.confirmedAt ?? now,
        updatedAt: now,
      })
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

    await this.auditService.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      actorType: 'USER',
      action: 'orders.status_changed',
      entityType: 'order',
      entityId: existing.id,
      beforeData: { status: fromStatus },
      afterData: { status: 'READY_TO_SHIP' },
      reason: input.reason,
      ipAddress: input.ipAddress,
    });

    return 'READY_TO_SHIP';
  }

  async putOrderOnHoldInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      orderId: string;
      actorUserId: string;
      reason: string;
      ipAddress: string | null;
    },
  ): Promise<OrderStatus> {
    const [existing] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
      .for('update');

    if (!existing) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
    }

    const fromStatus = existing.status as OrderStatus;
    if (fromStatus === 'ON_HOLD') {
      return 'ON_HOLD';
    }

    assertValidOrderTransition(fromStatus, 'ON_HOLD');

    await tx
      .update(orders)
      .set({
        status: 'ON_HOLD',
        updatedAt: new Date(),
      })
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

    await tx.insert(orderStatusHistory).values({
      tenantId: input.tenantId,
      orderId: existing.id,
      fromStatus,
      toStatus: 'ON_HOLD',
      changedBy: input.actorUserId,
      reason: input.reason,
    });

    await this.auditService.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      actorType: 'USER',
      action: 'orders.status_changed',
      entityType: 'order',
      entityId: existing.id,
      beforeData: { status: fromStatus },
      afterData: { status: 'ON_HOLD' },
      reason: input.reason,
      ipAddress: input.ipAddress,
    });

    return 'ON_HOLD';
  }

  private getScope(principal: AuthenticatedPrincipal, permKey: PermissionKey) {
    return principal.effectivePermissions.get(permKey) ?? null;
  }

  private assertOrderAccess(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
    row: { assignedUserId: string | null; createdBy: string },
  ): void {
    const scope = this.getScope(principal, permKey);
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', `Missing permission: ${permKey}`);
    }
    if (scope === 'ASSIGNED' && row.assignedUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Assigned scope restricts access to orders assigned to you.',
      );
    }
    if (scope === 'OWN' && row.createdBy !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Own scope restricts access to orders created by you.',
      );
    }
  }

  private toShippingAddressView(
    snapshot: StoredShippingAddressSnapshot,
    canRevealPii: boolean,
  ) {
    return {
      recipientName: snapshot.recipientName,
      phoneMasked: snapshot.phoneMasked,
      phone: canRevealPii ? this.aes.decrypt(snapshot.phoneEncrypted, 'pii') : null,
      district: snapshot.district,
      area: snapshot.area,
      addressLine: canRevealPii ? this.aes.decrypt(snapshot.addressLineEncrypted, 'pii') : null,
    };
  }

  private async releaseOrderStockInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      orderId: string;
      orderNumber: string;
      reason: string;
      actorUserId: string;
    },
  ): Promise<void> {
    const items = await tx
      .select({
        variantId: orderItems.variantId,
        quantity: orderItems.quantity,
      })
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, input.tenantId), eq(orderItems.orderId, input.orderId)))
      .orderBy(asc(orderItems.variantId));

    const aggregated = new Map<string, number>();
    for (const item of items) {
      if (!item.variantId) continue;
      aggregated.set(item.variantId, (aggregated.get(item.variantId) ?? 0) + item.quantity);
    }

    for (const [variantId, qty] of aggregated.entries()) {
      await this.catalogService.adjustStockInTx(tx, {
        tenantId: input.tenantId,
        variantId,
        quantityDelta: qty,
        movementType: 'ORDER_RELEASE',
        referenceType: 'order',
        referenceId: input.orderId,
        reason: `${input.reason} (${input.orderNumber})`,
        actorUserId: input.actorUserId,
        writeAudit: false,
      });
    }
  }

  private async fetchOrderDetailInTx(
    tx: OperixTx,
    principal: AuthenticatedPrincipal,
    tenantId: string,
    orderId: string,
    duplicateWarning: string | null = null,
  ): Promise<OrderDetailDto> {
    const [row] = await tx
      .select({
        order: orders,
        customerDisplayName: customers.displayName,
        customerPhoneMasked: customers.phoneMasked,
      })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId)))
      .limit(1);

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
    }

    const canRevealPii = principal.effectivePermissions.has('customers.pii.unmasked');
    const itemsRows = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, orderId)));

    const historyRows = await tx
      .select({
        row: orderStatusHistory,
        changedByName: users.fullName,
      })
      .from(orderStatusHistory)
      .leftJoin(users, eq(users.id, orderStatusHistory.changedBy))
      .where(and(eq(orderStatusHistory.tenantId, tenantId), eq(orderStatusHistory.orderId, orderId)))
      .orderBy(asc(orderStatusHistory.createdAt));

    const noteFilters = [
      eq(orderNotes.tenantId, tenantId),
      eq(orderNotes.orderId, orderId),
      ...(!principal.isPlatformStaff ? [eq(orderNotes.isClientVisible, true)] : []),
    ];

    const notesRows = await tx
      .select({
        row: orderNotes,
        authorUserName: users.fullName,
      })
      .from(orderNotes)
      .leftJoin(users, eq(users.id, orderNotes.authorUserId))
      .where(and(...noteFilters))
      .orderBy(asc(orderNotes.createdAt));

    const [pendingApproval] = await tx
      .select({ id: clientApprovals.id })
      .from(clientApprovals)
      .where(
        and(
          eq(clientApprovals.tenantId, tenantId),
          eq(clientApprovals.entityType, 'order'),
          eq(clientApprovals.entityId, orderId),
          eq(clientApprovals.approvalType, 'HIGH_VALUE_CANCEL'),
          eq(clientApprovals.status, 'PENDING'),
        ),
      )
      .limit(1);

    const o = row.order;
    const status = o.status as OrderStatus;

    const itemSnapshots: OrderItemSnapshotDto[] = itemsRows.map((it) => ({
      id: it.id,
      productId: it.productId,
      variantId: it.variantId,
      productNameSnapshot: it.productNameSnapshot,
      variantNameSnapshot: it.variantNameSnapshot,
      skuSnapshot: it.skuSnapshot,
      unitPriceMinor: it.unitPriceMinor,
      quantity: it.quantity,
      lineTotalMinor: it.lineTotalMinor,
    }));

    const statusHistory: OrderStatusHistoryDto[] = historyRows.map((h) => ({
      id: h.row.id,
      fromStatus: (h.row.fromStatus as OrderStatus | null) ?? null,
      toStatus: h.row.toStatus as OrderStatus,
      changedBy: h.row.changedBy,
      changedByName: h.changedByName ?? null,
      reason: h.row.reason,
      createdAt: h.row.createdAt.toISOString(),
    }));

    const mappedNotes: OrderNoteDto[] = notesRows.map((n) => ({
      id: n.row.id,
      orderId: n.row.orderId,
      authorUserId: n.row.authorUserId,
      authorUserName: n.authorUserName ?? null,
      isClientVisible: n.row.isClientVisible,
      body: n.row.body,
      createdAt: n.row.createdAt.toISOString(),
    }));

    const verification = await this.verificationLifecycle.getOrderVerificationSummaryInTx(
      tx,
      tenantId,
      orderId,
    );

    const shipmentRows = await tx
      .select({
        shipment: shipments,
        providerCode: courierProviders.code,
        providerName: courierProviders.name,
      })
      .from(shipments)
      .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
      .where(and(eq(shipments.tenantId, tenantId), eq(shipments.orderId, orderId)))
      .orderBy(desc(shipments.createdAt));

    const orderShipments: OrderShipmentSummaryDto[] = shipmentRows.map((s) => ({
      id: s.shipment.id,
      providerCode: s.providerCode as CourierProviderCode,
      providerName: s.providerName,
      trackingNumber: s.shipment.trackingNumber,
      externalShipmentId: s.shipment.externalShipmentId,
      status: s.shipment.status as ShipmentStatus,
      reconciliationRequired: s.shipment.reconciliationRequired,
      codAmountMinor: s.shipment.codAmountMinor,
      createdAt: s.shipment.createdAt.toISOString(),
    }));

    const returnRows = await tx
      .select()
      .from(returnRequests)
      .where(and(eq(returnRequests.tenantId, tenantId), eq(returnRequests.orderId, orderId)))
      .orderBy(desc(returnRequests.createdAt));

    const orderReturns: OrderReturnSummaryDto[] = returnRows.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      requestType: r.requestType as ReturnRequestType,
      status: r.status as ReturnStatus,
      reasonCode: r.reasonCode,
      createdAt: r.createdAt.toISOString(),
    }));

    return {
      id: o.id,
      tenantId: o.tenantId,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      customerDisplayName: row.customerDisplayName,
      customerPhoneMasked: row.customerPhoneMasked,
      sourceConversationId: o.sourceConversationId,
      sourceChannel: (o.sourceChannel as ChannelType | null) ?? null,
      status,
      paymentMethod: o.paymentMethod as PaymentMethod,
      subtotalMinor: o.subtotalMinor,
      discountMinor: o.discountMinor,
      deliveryFeeMinor: o.deliveryFeeMinor,
      totalMinor: o.totalMinor,
      codCollectibleMinor: o.codCollectibleMinor,
      currency: 'BDT',
      assignedUserId: o.assignedUserId,
      pendingApprovalId: pendingApproval?.id ?? null,
      itemCount: itemSnapshots.reduce((sum, it) => sum + it.quantity, 0),
      shippingAddressSnapshot: this.toShippingAddressView(o.shippingAddressSnapshot, canRevealPii),
      notes: o.notes,
      cancelReason: o.cancelReason,
      confirmedAt: o.confirmedAt?.toISOString() ?? null,
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
      allowedTransitions: listAllowedOrderTransitions(status),
      items: itemSnapshots,
      statusHistory,
      orderNotes: mappedNotes,
      duplicateWarning,
      verification,
      shipments: orderShipments,
      returns: orderReturns,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    };
  }

  async listOrders(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: OrdersQueryDto,
  ): Promise<PaginatedResult<OrderSummaryDto>> {
    const scope = this.getScope(principal, 'orders.read');
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters = [eq(orders.tenantId, tenantId)];

      if (scope === 'ASSIGNED') {
        filters.push(eq(orders.assignedUserId, principal.userId));
      } else if (scope === 'OWN') {
        filters.push(eq(orders.createdBy, principal.userId));
      }

      if (query.status) {
        filters.push(eq(orders.status, query.status));
      }
      if (query.paymentMethod) {
        filters.push(eq(orders.paymentMethod, query.paymentMethod));
      }
      if (query.customerId) {
        filters.push(eq(orders.customerId, query.customerId));
      }
      if (query.sourceConversationId) {
        filters.push(eq(orders.sourceConversationId, query.sourceConversationId));
      }
      if (query.dateFrom) {
        filters.push(gte(orders.createdAt, new Date(query.dateFrom)));
      }
      if (query.dateTo) {
        filters.push(lte(orders.createdAt, new Date(query.dateTo)));
      }
      if (query.search?.trim()) {
        const term = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(orders.orderNumber, term),
            ilike(customers.displayName, term),
            sql`${orders.shippingAddressSnapshot}->>'recipientName' ILIKE ${term}`,
          )!,
        );
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters));
      const count = countRow?.count ?? 0;

      const orderExprs = resolveSortOrder(
        {
          orderNumber: orders.orderNumber,
          customerDisplayName: customers.displayName,
          status: orders.status,
          paymentMethod: orders.paymentMethod,
          totalMinor: orders.totalMinor,
          codCollectibleMinor: orders.codCollectibleMinor,
          createdAt: orders.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(orders.createdAt),
      );

      const rows = await tx
        .select({
          order: orders,
          customerDisplayName: customers.displayName,
          customerPhoneMasked: customers.phoneMasked,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const orderIds = rows.map((r) => r.order.id);
      const itemCounts = new Map<string, number>();
      const approvalByOrder = new Map<string, string>();

      if (orderIds.length > 0) {
        const countRows = await tx
          .select({
            orderId: orderItems.orderId,
            qtySum: sql<number>`COALESCE(SUM(${orderItems.quantity}), 0)::int`,
          })
          .from(orderItems)
          .where(and(eq(orderItems.tenantId, tenantId), inArray(orderItems.orderId, orderIds)))
          .groupBy(orderItems.orderId);
        for (const cr of countRows) {
          itemCounts.set(cr.orderId, cr.qtySum);
        }

        const pendingApprovals = await tx
          .select({ id: clientApprovals.id, entityId: clientApprovals.entityId })
          .from(clientApprovals)
          .where(
            and(
              eq(clientApprovals.tenantId, tenantId),
              eq(clientApprovals.entityType, 'order'),
              eq(clientApprovals.approvalType, 'HIGH_VALUE_CANCEL'),
              eq(clientApprovals.status, 'PENDING'),
              inArray(clientApprovals.entityId, orderIds),
            ),
          );
        for (const pa of pendingApprovals) {
          approvalByOrder.set(pa.entityId, pa.id);
        }
      }

      const items: OrderSummaryDto[] = rows.map((r) => ({
        id: r.order.id,
        tenantId: r.order.tenantId,
        orderNumber: r.order.orderNumber,
        customerId: r.order.customerId,
        customerDisplayName: r.customerDisplayName,
        customerPhoneMasked: r.customerPhoneMasked,
        sourceConversationId: r.order.sourceConversationId,
        sourceChannel: (r.order.sourceChannel as ChannelType | null) ?? null,
        status: r.order.status as OrderStatus,
        paymentMethod: r.order.paymentMethod as PaymentMethod,
        subtotalMinor: r.order.subtotalMinor,
        discountMinor: r.order.discountMinor,
        deliveryFeeMinor: r.order.deliveryFeeMinor,
        totalMinor: r.order.totalMinor,
        codCollectibleMinor: r.order.codCollectibleMinor,
        currency: 'BDT',
        assignedUserId: r.order.assignedUserId,
        pendingApprovalId: approvalByOrder.get(r.order.id) ?? null,
        itemCount: itemCounts.get(r.order.id) ?? 0,
        createdAt: r.order.createdAt.toISOString(),
        updatedAt: r.order.updatedAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total: count ?? 0,
        totalPages: Math.max(1, Math.ceil((count ?? 0) / query.limit)),
      });
    });
  }

  async getOrderDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    orderId: string,
  ): Promise<OrderDetailDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const detail = await this.fetchOrderDetailInTx(tx, principal, tenantId, orderId);
      const [ownerRow] = await tx
        .select({ assignedUserId: orders.assignedUserId, createdBy: orders.createdBy })
        .from(orders)
        .where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId)))
        .limit(1);
      if (ownerRow) {
        this.assertOrderAccess(principal, 'orders.read', ownerRow);
      }
      return detail;
    });
  }

  async createOrder(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateOrderDto;
    ipAddress: string | null;
  }): Promise<OrderDetailDto> {
    const aggregatedQuantities = new Map<string, number>();
    for (const item of input.dto.items) {
      aggregatedQuantities.set(
        item.productVariantId,
        (aggregatedQuantities.get(item.productVariantId) ?? 0) + item.quantity,
      );
    }
    const sortedVariantIds = Array.from(aggregatedQuantities.keys()).sort();

    const txResult = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [customer] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, input.tenantId),
            eq(customers.id, input.dto.customerId),
            isNull(customers.deletedAt),
          ),
        )
        .limit(1);

      if (!customer) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Customer not found in this tenant.');
      }

      let sourceChannel: ChannelType | null = null;
      let conversationAssigneeId: string | null = null;
      if (input.dto.sourceConversationId) {
        const [convo] = await tx
          .select({
            id: conversations.id,
            customerId: conversations.customerId,
            assignedUserId: conversations.assignedUserId,
            channel: channelConnections.channel,
          })
          .from(conversations)
          .innerJoin(
            channelConnections,
            eq(channelConnections.id, conversations.channelConnectionId),
          )
          .where(
            and(
              eq(conversations.tenantId, input.tenantId),
              eq(conversations.id, input.dto.sourceConversationId),
            ),
          )
          .limit(1);

        if (!convo) {
          throw new DomainException(
            'RESOURCE_NOT_FOUND',
            'Linked source conversation not found in this tenant.',
          );
        }
        sourceChannel = convo.channel as ChannelType;
        conversationAssigneeId = convo.assignedUserId;
      }

      // Lock all requested variants deterministically to prevent concurrent overselling (TEST-021)
      const lockedVariants = await tx
        .select({
          variant: productVariants,
          productName: products.name,
          productActive: products.isActive,
          productDeletedAt: products.deletedAt,
        })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(
          and(
            eq(productVariants.tenantId, input.tenantId),
            inArray(productVariants.id, sortedVariantIds),
            isNull(productVariants.deletedAt),
          ),
        )
        .orderBy(asc(productVariants.id))
        .for('update');

      const variantById = new Map(lockedVariants.map((row) => [row.variant.id, row]));
      for (const variantId of sortedVariantIds) {
        const found = variantById.get(variantId);
        if (!found || found.productDeletedAt || !found.variant.isActive || !found.productActive) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Product variant ${variantId} is unavailable or inactive.`,
          );
        }
        const neededQty = aggregatedQuantities.get(variantId) ?? 0;
        if (found.variant.stockQuantity < neededQty) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `INSUFFICIENT_STOCK: Variant ${found.variant.sku} has ${found.variant.stockQuantity} in stock (requested ${neededQty}).`,
            {
              fieldErrors: {
                items: [
                  `INSUFFICIENT_STOCK for SKU ${found.variant.sku}: available ${found.variant.stockQuantity}`,
                ],
              },
            },
          );
        }
      }

      // Check 24h recent duplicate order (customerId + any overlapping variant)
      const dupWindowStart = new Date(Date.now() - ORDER_DUPLICATE_WINDOW_HOURS * 60 * 60 * 1000);
      const [recentDup] = await tx
        .select({
          orderNumber: orders.orderNumber,
          id: orders.id,
        })
        .from(orders)
        .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
        .where(
          and(
            eq(orders.tenantId, input.tenantId),
            eq(orders.customerId, input.dto.customerId),
            ne(orders.status, 'CANCELLED'),
            gte(orders.createdAt, dupWindowStart),
            inArray(orderItems.variantId, sortedVariantIds),
          ),
        )
        .orderBy(desc(orders.createdAt))
        .limit(1);

      let duplicateWarning: string | null = null;
      if (recentDup) {
        duplicateWarning = `Recent order ${recentDup.orderNumber} contains matching items placed within ${ORDER_DUPLICATE_WINDOW_HOURS}h.`;
        if (!input.dto.confirmDuplicate) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            `DUPLICATE_ORDER_WARNING: ${duplicateWarning} Resubmit with confirmDuplicate: true to confirm.`,
            {
              fieldErrors: {
                confirmDuplicate: [duplicateWarning],
              },
            },
          );
        }
      }

      const pricing = this.pricingService.computeOrderTotals({
        items: sortedVariantIds.map((vid) => ({
          productVariantId: vid,
          unitPriceMinor: variantById.get(vid)!.variant.sellingPriceMinor,
          quantity: aggregatedQuantities.get(vid)!,
        })),
        discountMinor: input.dto.discountMinor,
        deliveryFeeMinor: input.dto.deliveryFeeMinor,
        paymentMethod: input.dto.paymentMethod,
      });

      const [settingsRow] = await tx
        .select({ codVerificationRequired: tenantSettings.codVerificationRequired })
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, input.tenantId))
        .limit(1);

      const initialStatus: OrderStatus = input.dto.isDraft
        ? 'DRAFT'
        : input.dto.paymentMethod === 'COD' && (settingsRow?.codVerificationRequired ?? true)
          ? 'PENDING_VERIFICATION'
          : 'CONFIRMED';

      const [updatedTenant] = await tx
        .update(tenants)
        .set({
          orderSeqCounter: sql`${tenants.orderSeqCounter} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, input.tenantId))
        .returning({ orderSeqCounter: tenants.orderSeqCounter });

      if (!updatedTenant) {
        throw new Error('Failed to advance tenant order sequence counter');
      }

      const year = new Date().getUTCFullYear();
      const orderNumber = `OPX-${year}-${String(updatedTenant.orderSeqCounter).padStart(6, '0')}`;

      const normalizedPhone = normalizeBdPhone(input.dto.shippingAddress.phone);
      const snapshotPayload: StoredShippingAddressSnapshot = {
        recipientName: input.dto.shippingAddress.recipientName,
        phoneMasked: maskBdPhone(normalizedPhone),
        phoneEncrypted: this.aes.encrypt(normalizedPhone, 'pii'),
        district: input.dto.shippingAddress.district,
        area: input.dto.shippingAddress.area,
        addressLineEncrypted: this.aes.encrypt(input.dto.shippingAddress.addressLine, 'pii'),
      };

      const assignedUserId =
        conversationAssigneeId ?? (input.principal.isPlatformStaff ? input.principal.userId : null);

      const [createdOrder] = await tx
        .insert(orders)
        .values({
          tenantId: input.tenantId,
          orderNumber,
          customerId: input.dto.customerId,
          sourceConversationId: input.dto.sourceConversationId ?? null,
          sourceChannel,
          status: initialStatus,
          paymentMethod: input.dto.paymentMethod,
          subtotalMinor: pricing.subtotalMinor,
          discountMinor: pricing.discountMinor,
          deliveryFeeMinor: pricing.deliveryFeeMinor,
          totalMinor: pricing.totalMinor,
          codCollectibleMinor: pricing.codCollectibleMinor,
          currency: 'BDT',
          shippingAddressSnapshot: snapshotPayload,
          assignedUserId,
          notes: input.dto.notes ?? null,
          createdBy: input.principal.userId,
          confirmedAt: initialStatus === 'CONFIRMED' ? new Date() : null,
        })
        .returning();

      if (!createdOrder) {
        throw new Error('Failed to create order record');
      }

      await tx.insert(orderItems).values(
        pricing.lineTotals.map((lt) => {
          const found = variantById.get(lt.productVariantId)!;
          return {
            tenantId: input.tenantId,
            orderId: createdOrder.id,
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

      await tx.insert(orderStatusHistory).values({
        tenantId: input.tenantId,
        orderId: createdOrder.id,
        fromStatus: null,
        toStatus: initialStatus,
        changedBy: input.principal.userId,
        reason: input.dto.sourceConversationId
          ? 'Created from Unified Inbox conversation'
          : 'Order created',
      });

      if (initialStatus === 'PENDING_VERIFICATION') {
        await this.verificationLifecycle.ensureTaskForOrderInTx(tx, {
          tenantId: input.tenantId,
          orderId: createdOrder.id,
          customerId: customer.id,
          assignedUserId,
          district: input.dto.shippingAddress.district,
          area: input.dto.shippingAddress.area,
          addressLine: input.dto.shippingAddress.addressLine,
        });
      }

      const outboxIds: string[] = [];
      for (const lt of pricing.lineTotals) {
        const stockRes = await this.catalogService.adjustStockInTx(tx, {
          tenantId: input.tenantId,
          variantId: lt.productVariantId,
          quantityDelta: -lt.quantity,
          movementType: 'ORDER_RESERVE',
          referenceType: 'order',
          referenceId: createdOrder.id,
          reason: `Reserved for order ${orderNumber}`,
          actorUserId: input.principal.userId,
          writeAudit: false,
        });
        if (stockRes.lowStockOutboxId) {
          outboxIds.push(stockRes.lowStockOutboxId);
        }
      }

      await tx
        .update(customers)
        .set({
          totalOrdersCount: sql`${customers.totalOrdersCount} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, customer.id)));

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
          sourceEntityId: createdOrder.id,
          quantity: 1,
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.created',
        entityType: 'order',
        entityId: createdOrder.id,
        afterData: {
          orderNumber,
          status: initialStatus,
          totalMinor: pricing.totalMinor,
          itemCount: pricing.lineTotals.reduce((acc, l) => acc + l.quantity, 0),
        },
        ipAddress: input.ipAddress,
      });

      const orderOutboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'order',
        aggregateId: createdOrder.id,
        eventName: 'orders.created',
        queueName:
          initialStatus === 'PENDING_VERIFICATION' ? 'cod-verification' : 'notifications',
        payload: {
          tenantId: input.tenantId,
          orderId: createdOrder.id,
          orderNumber,
          status: initialStatus,
          paymentMethod: input.dto.paymentMethod,
          totalMinor: pricing.totalMinor,
        },
      });
      outboxIds.push(orderOutboxId);

      let emittedCardMessage: {
        id: string;
        tenantId: string;
        conversationId: string;
        externalMessageId: string | null;
        direction: MessageDirection;
        senderType: MessageSenderType;
        messageType: MessageType;
        body: string | null;
        replyToMessageId: string | null;
        deliveryStatus: DeliveryStatus;
        sentByUserId: string | null;
        sentByUserName: string | null;
        providerErrorCode: string | null;
        providerErrorMessage: string | null;
        attachments: never[];
        sentAt: string | null;
        deliveredAt: string | null;
        readAt: string | null;
        createdAt: string;
      } | null = null;

      if (input.dto.sourceConversationId) {
        const formattedTotal = formatBdtMinor(pricing.totalMinor, 'en');
        const cardBody = `Order ${orderNumber} (${initialStatus}) created · ${pricing.lineTotals.reduce((acc, l) => acc + l.quantity, 0)} item(s) · Total ${formattedTotal}`;
        const [cardMsg] = await tx
          .insert(messages)
          .values({
            tenantId: input.tenantId,
            conversationId: input.dto.sourceConversationId,
            direction: 'OUTBOUND',
            senderType: 'SYSTEM',
            messageType: 'ORDER_SUMMARY',
            body: cardBody,
            deliveryStatus: 'SENT',
            sentByUserId: input.principal.userId,
            sentAt: new Date(),
          })
          .returning();

        await tx
          .update(conversations)
          .set({
            lastMessagePreview: cardBody.slice(0, 260),
            lastMessageAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(conversations.tenantId, input.tenantId),
              eq(conversations.id, input.dto.sourceConversationId),
            ),
          );

        if (cardMsg) {
          emittedCardMessage = {
            id: cardMsg.id,
            tenantId: cardMsg.tenantId,
            conversationId: cardMsg.conversationId,
            externalMessageId: null,
            direction: 'OUTBOUND',
            senderType: 'SYSTEM',
            messageType: 'ORDER_SUMMARY',
            body: cardMsg.body,
            replyToMessageId: null,
            deliveryStatus: 'SENT',
            sentByUserId: cardMsg.sentByUserId,
            sentByUserName: input.principal.fullName,
            providerErrorCode: null,
            providerErrorMessage: null,
            attachments: [],
            sentAt: cardMsg.sentAt?.toISOString() ?? null,
            deliveredAt: null,
            readAt: null,
            createdAt: cardMsg.createdAt.toISOString(),
          };
        }
      }

      const detail = await this.fetchOrderDetailInTx(
        tx,
        input.principal,
        input.tenantId,
        createdOrder.id,
        duplicateWarning,
      );

      return { detail, outboxIds, emittedCardMessage };
    });

    for (const obId of txResult.outboxIds) {
      await this.outboxService.notifyRelayBestEffort(obId);
    }
    if (txResult.emittedCardMessage) {
      await this.realtimeEmitter.emitMessageReceived({
        tenantId: input.tenantId,
        conversationId: txResult.emittedCardMessage.conversationId,
        message: txResult.emittedCardMessage,
      });
    }

    return txResult.detail;
  }

  async updateOrder(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    orderId: string;
    dto: UpdateOrderDto;
    ipAddress: string | null;
  }): Promise<OrderDetailDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
        .for('update');

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
      }
      this.assertOrderAccess(input.principal, 'orders.update', existing);

      const currentStatus = existing.status as OrderStatus;
      if (NON_EDITABLE_ORDER_STATUSES.has(currentStatus)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Order in status ${currentStatus} cannot be edited directly.`,
        );
      }

      const nextDiscount =
        input.dto.discountMinor !== undefined ? input.dto.discountMinor : existing.discountMinor;
      const nextDeliveryFee =
        input.dto.deliveryFeeMinor !== undefined
          ? input.dto.deliveryFeeMinor
          : existing.deliveryFeeMinor;

      const itemsRows = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.tenantId, input.tenantId), eq(orderItems.orderId, existing.id)));

      const pricing = this.pricingService.computeOrderTotals({
        items: itemsRows.map((i) => ({
          productVariantId: i.variantId ?? i.id,
          unitPriceMinor: i.unitPriceMinor,
          quantity: i.quantity,
        })),
        discountMinor: nextDiscount,
        deliveryFeeMinor: nextDeliveryFee,
        paymentMethod: existing.paymentMethod as PaymentMethod,
      });

      let nextAddress = existing.shippingAddressSnapshot;
      if (input.dto.shippingAddress) {
        const normalizedPhone = normalizeBdPhone(input.dto.shippingAddress.phone);
        nextAddress = {
          recipientName: input.dto.shippingAddress.recipientName,
          phoneMasked: maskBdPhone(normalizedPhone),
          phoneEncrypted: this.aes.encrypt(normalizedPhone, 'pii'),
          district: input.dto.shippingAddress.district,
          area: input.dto.shippingAddress.area,
          addressLineEncrypted: this.aes.encrypt(input.dto.shippingAddress.addressLine, 'pii'),
        };
      }

      await tx
        .update(orders)
        .set({
          shippingAddressSnapshot: nextAddress,
          discountMinor: pricing.discountMinor,
          deliveryFeeMinor: pricing.deliveryFeeMinor,
          totalMinor: pricing.totalMinor,
          codCollectibleMinor: pricing.codCollectibleMinor,
          ...(input.dto.notes !== undefined ? { notes: input.dto.notes } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.updated',
        entityType: 'order',
        entityId: existing.id,
        beforeData: {
          discountMinor: existing.discountMinor,
          deliveryFeeMinor: existing.deliveryFeeMinor,
          totalMinor: existing.totalMinor,
        },
        afterData: {
          discountMinor: pricing.discountMinor,
          deliveryFeeMinor: pricing.deliveryFeeMinor,
          totalMinor: pricing.totalMinor,
        },
        ipAddress: input.ipAddress,
      });

      return this.fetchOrderDetailInTx(tx, input.principal, input.tenantId, existing.id);
    });
  }

  async transitionStatus(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    orderId: string;
    dto: TransitionOrderStatusDto;
    ipAddress: string | null;
  }): Promise<OrderDetailDto> {
    const { detail, outboxId, cancelledCbIds } = await this.tenantDb.withTenant(
      input.tenantId,
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
          .for('update');

        if (!existing) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
        }
        this.assertOrderAccess(input.principal, 'orders.update', existing);

        const fromStatus = existing.status as OrderStatus;
        assertValidOrderTransition(fromStatus, input.dto.toStatus);

        await tx
          .update(orders)
          .set({
            status: input.dto.toStatus,
            ...(input.dto.toStatus === 'CONFIRMED' && !existing.confirmedAt
              ? { confirmedAt: new Date() }
              : {}),
            ...(input.dto.toStatus === 'CANCELLED'
              ? {
                  cancelledAt: new Date(),
                  cancelReason: input.dto.reason ?? 'Status transitioned to CANCELLED',
                }
              : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: existing.id,
          fromStatus,
          toStatus: input.dto.toStatus,
          changedBy: input.principal.userId,
          reason: input.dto.reason ?? null,
        });

        let cbIds: string[] = [];
        if (input.dto.toStatus === 'CANCELLED') {
          await this.releaseOrderStockInTx(tx, {
            tenantId: input.tenantId,
            orderId: existing.id,
            orderNumber: existing.orderNumber,
            reason: input.dto.reason ?? 'Order cancelled',
            actorUserId: input.principal.userId,
          });
          cbIds = await this.verificationLifecycle.cancelTaskForOrderInTx(tx, {
            tenantId: input.tenantId,
            orderId: existing.id,
            actorUserId: input.principal.userId,
            reason: input.dto.reason ?? 'Order cancelled externally',
          });
        }

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'orders.status_changed',
          entityType: 'order',
          entityId: existing.id,
          beforeData: { status: fromStatus },
          afterData: { status: input.dto.toStatus },
          reason: input.dto.reason ?? null,
          ipAddress: input.ipAddress,
        });

        const obId = await this.outboxService.writeInTx(tx, {
          tenantId: input.tenantId,
          aggregateType: 'order',
          aggregateId: existing.id,
          eventName: 'orders.status_changed',
          queueName: 'notifications',
          payload: {
            tenantId: input.tenantId,
            orderId: existing.id,
            orderNumber: existing.orderNumber,
            fromStatus,
            toStatus: input.dto.toStatus,
          },
        });

        const d = await this.fetchOrderDetailInTx(tx, input.principal, input.tenantId, existing.id);
        return { detail: d, outboxId: obId, cancelledCbIds: cbIds };
      },
    );

    await this.verificationLifecycle.cancelDelayedCallbackJobs(cancelledCbIds);
    await this.outboxService.notifyRelayBestEffort(outboxId);
    return detail;
  }

  async requestCancelInTx(
    tx: OperixTx,
    input: {
      principal: AuthenticatedPrincipal;
      tenantId: string;
      orderId: string;
      dto: CancelOrderRequestDto;
      ipAddress: string | null;
    },
  ): Promise<{
    res: CancelOrderResponseDto;
    outboxId: string | null;
    cancelledCallbackScheduleIds: string[];
  }> {
    const [existing] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
      .for('update');

    if (!existing) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
    }
    this.assertOrderAccess(input.principal, 'orders.cancel.request', existing);

    const currentStatus = existing.status as OrderStatus;
    if (NON_DIRECT_CANCELLABLE_STATUSES.has(currentStatus)) {
      throw new DomainException(
        'INVALID_STATE_TRANSITION',
        `Order in status ${currentStatus} cannot be cancelled directly via cancel request.`,
      );
    }

    const [settingsRow] = await tx
      .select({ cancelThresholdMinor: tenantSettings.cancelClientApprovalThresholdMinor })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, input.tenantId))
      .limit(1);

    const thresholdMinor = settingsRow?.cancelThresholdMinor ?? 500000;
    const canImmediateCancel =
      (currentStatus === 'DRAFT' || currentStatus === 'PENDING_VERIFICATION') &&
      existing.totalMinor <= thresholdMinor;

    if (canImmediateCancel) {
      await tx
        .update(orders)
        .set({
          status: 'CANCELLED',
          cancelReason: input.dto.reason,
          cancelledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

      await tx.insert(orderStatusHistory).values({
        tenantId: input.tenantId,
        orderId: existing.id,
        fromStatus: currentStatus,
        toStatus: 'CANCELLED',
        changedBy: input.principal.userId,
        reason: input.dto.reason,
      });

      await this.releaseOrderStockInTx(tx, {
        tenantId: input.tenantId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        reason: input.dto.reason,
        actorUserId: input.principal.userId,
      });

      const cancelledCallbackScheduleIds = await this.verificationLifecycle.cancelTaskForOrderInTx(
        tx,
        {
          tenantId: input.tenantId,
          orderId: existing.id,
          actorUserId: input.principal.userId,
          reason: input.dto.reason,
        },
      );

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.cancel_requested',
        entityType: 'order',
        entityId: existing.id,
        beforeData: { status: currentStatus },
        afterData: { status: 'CANCELLED', immediate: true },
        reason: input.dto.reason,
        ipAddress: input.ipAddress,
      });

      const detail = await this.fetchOrderDetailInTx(
        tx,
        input.principal,
        input.tenantId,
        existing.id,
      );
      return {
        res: { order: detail, approvalRequired: false, approvalId: null },
        outboxId: null as string | null,
        cancelledCallbackScheduleIds,
      };
    }

    const [existingPending] = await tx
      .select({ id: clientApprovals.id })
      .from(clientApprovals)
      .where(
        and(
          eq(clientApprovals.tenantId, input.tenantId),
          eq(clientApprovals.entityType, 'order'),
          eq(clientApprovals.entityId, existing.id),
          eq(clientApprovals.approvalType, 'HIGH_VALUE_CANCEL'),
          eq(clientApprovals.status, 'PENDING'),
        ),
      )
      .limit(1);

    if (existingPending) {
      throw new DomainException(
        'APPROVAL_ALREADY_PROCESSED',
        'A cancellation approval request is already pending for this order.',
      );
    }

    if (currentStatus !== 'ON_HOLD') {
      await tx
        .update(orders)
        .set({
          status: 'ON_HOLD',
          updatedAt: new Date(),
        })
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

      await tx.insert(orderStatusHistory).values({
        tenantId: input.tenantId,
        orderId: existing.id,
        fromStatus: currentStatus,
        toStatus: 'ON_HOLD',
        changedBy: input.principal.userId,
        reason: `Cancellation approval requested: ${input.dto.reason}`,
      });
    }

    const [approval] = await tx
      .insert(clientApprovals)
      .values({
        tenantId: input.tenantId,
        approvalType: 'HIGH_VALUE_CANCEL',
        entityType: 'order',
        entityId: existing.id,
        requestedBy: input.principal.userId,
        status: 'PENDING',
        payloadSnapshot: {
          orderNumber: existing.orderNumber,
          previousStatus: currentStatus,
          totalMinor: existing.totalMinor,
          thresholdMinor,
          reason: input.dto.reason,
        },
        expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      })
      .returning({ id: clientApprovals.id });

    await this.auditService.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.principal.userId,
      actorType: 'USER',
      action: 'orders.cancel_requested',
      entityType: 'order',
      entityId: existing.id,
      beforeData: { status: currentStatus },
      afterData: { status: 'ON_HOLD', approvalId: approval?.id ?? null },
      reason: input.dto.reason,
      ipAddress: input.ipAddress,
    });

    const obId = await this.outboxService.writeInTx(tx, {
      tenantId: input.tenantId,
      aggregateType: 'order',
      aggregateId: existing.id,
      eventName: 'orders.cancel_approval_requested',
      queueName: 'notifications',
      payload: {
        tenantId: input.tenantId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        approvalId: approval?.id ?? null,
      },
    });

    const detail = await this.fetchOrderDetailInTx(
      tx,
      input.principal,
      input.tenantId,
      existing.id,
    );
    return {
      res: { order: detail, approvalRequired: true, approvalId: approval?.id ?? null },
      outboxId: obId,
      cancelledCallbackScheduleIds: [],
    };
  }

  async requestCancel(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    orderId: string;
    dto: CancelOrderRequestDto;
    ipAddress: string | null;
  }): Promise<CancelOrderResponseDto> {
    const { res, outboxId, cancelledCallbackScheduleIds } = await this.tenantDb.withTenant(
      input.tenantId,
      async (tx) => this.requestCancelInTx(tx, input),
    );

    await this.verificationLifecycle.cancelDelayedCallbackJobs(cancelledCallbackScheduleIds);
    if (outboxId) {
      await this.outboxService.notifyRelayBestEffort(outboxId);
    }
    return res;
  }

  async approveCancel(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    orderId: string;
    dto: ApproveCancelOrderDto;
    ipAddress: string | null;
  }): Promise<OrderDetailDto> {
    const { detail, cancelledCbIds } = await this.tenantDb.withTenant(
      input.tenantId,
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
          .for('update');

        if (!existing) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
        }

        const [approval] = await tx
          .select()
          .from(clientApprovals)
          .where(
            and(
              eq(clientApprovals.tenantId, input.tenantId),
              eq(clientApprovals.entityType, 'order'),
              eq(clientApprovals.entityId, existing.id),
              eq(clientApprovals.approvalType, 'HIGH_VALUE_CANCEL'),
              eq(clientApprovals.status, 'PENDING'),
            ),
          )
          .limit(1);

        if (!approval) {
          throw new DomainException(
            'APPROVAL_ALREADY_PROCESSED',
            'No pending cancellation approval found for this order.',
          );
        }

        await tx
          .update(clientApprovals)
          .set({
            status: input.dto.decision,
            decisionBy: input.principal.userId,
            decisionAt: new Date(),
            decisionReason: input.dto.reason,
            updatedAt: new Date(),
          })
          .where(eq(clientApprovals.id, approval.id));

        const currentStatus = existing.status as OrderStatus;
        const snap = approval.payloadSnapshot as { previousStatus?: OrderStatus; reason?: string };
        let cbIds: string[] = [];

        if (input.dto.decision === 'APPROVED') {
          await tx
            .update(orders)
            .set({
              status: 'CANCELLED',
              cancelReason: snap.reason ?? input.dto.reason,
              cancelledAt: new Date(),
              updatedAt: new Date(),
            })
            .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

          await tx.insert(orderStatusHistory).values({
            tenantId: input.tenantId,
            orderId: existing.id,
            fromStatus: currentStatus,
            toStatus: 'CANCELLED',
            changedBy: input.principal.userId,
            reason: `Cancellation approved: ${input.dto.reason}`,
          });

          await this.releaseOrderStockInTx(tx, {
            tenantId: input.tenantId,
            orderId: existing.id,
            orderNumber: existing.orderNumber,
            reason: input.dto.reason,
            actorUserId: input.principal.userId,
          });

          cbIds = await this.verificationLifecycle.cancelTaskForOrderInTx(tx, {
            tenantId: input.tenantId,
            orderId: existing.id,
            actorUserId: input.principal.userId,
            reason: `Cancellation approved: ${input.dto.reason}`,
          });
        } else {
          const restoreStatus: OrderStatus =
            snap.previousStatus && snap.previousStatus !== 'ON_HOLD'
              ? snap.previousStatus
              : 'CONFIRMED';

          await tx
            .update(orders)
            .set({
              status: restoreStatus,
              updatedAt: new Date(),
            })
            .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, existing.id)));

          await tx.insert(orderStatusHistory).values({
            tenantId: input.tenantId,
            orderId: existing.id,
            fromStatus: currentStatus,
            toStatus: restoreStatus,
            changedBy: input.principal.userId,
            reason: `Cancellation rejected: ${input.dto.reason}`,
          });
        }

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'orders.cancel_decided',
          entityType: 'order',
          entityId: existing.id,
          beforeData: { status: currentStatus },
          afterData: {
            decision: input.dto.decision,
            approvalId: approval.id,
          },
          reason: input.dto.reason,
          ipAddress: input.ipAddress,
        });

        const detail = await this.fetchOrderDetailInTx(
          tx,
          input.principal,
          input.tenantId,
          existing.id,
        );
        return { detail, cancelledCbIds: cbIds };
      },
    );

    await this.verificationLifecycle.cancelDelayedCallbackJobs(cancelledCbIds);
    return detail;
  }

  async addNote(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    orderId: string;
    dto: AddOrderNoteDto;
    ipAddress: string | null;
  }): Promise<OrderNoteDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select({
          id: orders.id,
          assignedUserId: orders.assignedUserId,
          createdBy: orders.createdBy,
        })
        .from(orders)
        .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.orderId)))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
      }
      this.assertOrderAccess(input.principal, 'orders.update', existing);

      const isClientVisible = input.principal.isPlatformStaff ? input.dto.isClientVisible : true;

      const [inserted] = await tx
        .insert(orderNotes)
        .values({
          tenantId: input.tenantId,
          orderId: existing.id,
          authorUserId: input.principal.userId,
          isClientVisible,
          body: input.dto.body,
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to create order note');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.note_added',
        entityType: 'order',
        entityId: existing.id,
        afterData: { isClientVisible, noteId: inserted.id },
        ipAddress: input.ipAddress,
      });

      return {
        id: inserted.id,
        orderId: inserted.orderId,
        authorUserId: inserted.authorUserId,
        authorUserName: input.principal.fullName,
        isClientVisible: inserted.isClientVisible,
        body: inserted.body,
        createdAt: inserted.createdAt.toISOString(),
      };
    });
  }

  async exportOrdersCsv(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    ipAddress: string | null;
  }): Promise<string> {
    const scope = this.getScope(input.principal, 'orders.read');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const filters = [eq(orders.tenantId, input.tenantId)];
      if (scope === 'ASSIGNED') {
        filters.push(eq(orders.assignedUserId, input.principal.userId));
      } else if (scope === 'OWN') {
        filters.push(eq(orders.createdBy, input.principal.userId));
      }

      const rows = await tx
        .select({
          order: orders,
          customerName: customers.displayName,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(...filters))
        .orderBy(desc(orders.createdAt));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.exported',
        entityType: 'order',
        afterData: { exportedCount: rows.length },
        ipAddress: input.ipAddress,
      });

      return serializeCsvRows(
        [
          'order_number',
          'customer_name',
          'recipient_name',
          'phone_masked',
          'district',
          'area',
          'status',
          'payment_method',
          'subtotal_bdt',
          'discount_bdt',
          'delivery_fee_bdt',
          'total_bdt',
          'cod_collectible_bdt',
          'created_at',
        ],
        rows.map((r) => {
          const stripBdt = (minor: number) =>
            formatBdtMinor(minor, 'en').replace(/^৳\s*/, '').replace(/,/g, '');
          const snap = r.order.shippingAddressSnapshot;
          return [
            r.order.orderNumber,
            r.customerName,
            snap.recipientName,
            snap.phoneMasked,
            snap.district,
            snap.area,
            r.order.status,
            r.order.paymentMethod,
            stripBdt(r.order.subtotalMinor),
            stripBdt(r.order.discountMinor),
            stripBdt(r.order.deliveryFeeMinor),
            stripBdt(r.order.totalMinor),
            stripBdt(r.order.codCollectibleMinor),
            r.order.createdAt.toISOString(),
          ];
        }),
      );
    });
  }
}
