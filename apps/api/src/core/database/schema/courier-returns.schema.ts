import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { orderItems, orders } from './catalog-orders.schema.js';
import {
  connectionStatusEnum,
  refundStatusEnum,
  returnStatusEnum,
  shipmentStatusEnum,
} from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-073: courier_providers (GLOBAL_REFERENCE)
export const courierProviders = pgTable(
  'courier_providers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    supportsApiBooking: boolean('supports_api_booking').notNull(),
    supportsWebhooks: boolean('supports_webhooks').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [uniqueIndex('uq_courier_providers_code').on(table.code)],
);

// DB-074: courier_accounts (TENANT_SCOPED)
export const courierAccounts = pgTable(
  'courier_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => courierProviders.id, { onDelete: 'restrict' }),
    accountLabel: varchar('account_label', { length: 120 }).notNull(),
    ownershipType: varchar('ownership_type', { length: 20 }).notNull(),
    encryptedCredentials: text('encrypted_credentials'),
    status: connectionStatusEnum('status').notNull().default('ACTIVE'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_courier_accounts_tenant_provider_status').on(
      table.tenantId,
      table.providerId,
      table.status,
    ),
    pgPolicy('rls_courier_accounts_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-075: courier_pickup_stores (TENANT_SCOPED)
export const courierPickupStores = pgTable(
  'courier_pickup_stores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    courierAccountId: uuid('courier_account_id')
      .notNull()
      .references(() => courierAccounts.id, { onDelete: 'cascade' }),
    externalStoreId: varchar('external_store_id', { length: 120 }).notNull(),
    storeName: varchar('store_name', { length: 180 }).notNull(),
    address: text('address').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_courier_pickup_stores_account_ext').on(
      table.courierAccountId,
      table.externalStoreId,
    ),
    pgPolicy('rls_courier_pickup_stores_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-076: shipments (TENANT_SCOPED)
export const shipments = pgTable(
  'shipments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    courierProviderId: uuid('courier_provider_id')
      .notNull()
      .references(() => courierProviders.id, { onDelete: 'restrict' }),
    courierAccountId: uuid('courier_account_id').references(() => courierAccounts.id, {
      onDelete: 'restrict',
    }),
    shipmentDirection: varchar('shipment_direction', { length: 16 }).notNull().default('OUTBOUND'),
    externalShipmentId: varchar('external_shipment_id', { length: 255 }),
    trackingNumber: varchar('tracking_number', { length: 255 }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    status: shipmentStatusEnum('status').notNull(),
    codAmountMinor: bigint('cod_amount_minor', { mode: 'number' }).notNull(),
    deliveryFeeMinor: bigint('delivery_fee_minor', { mode: 'number' }),
    reconciliationRequired: boolean('reconciliation_required').notNull().default(false),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_shipments_tenant_idempotency').on(table.tenantId, table.idempotencyKey),
    uniqueIndex('uq_shipments_provider_external_id')
      .on(table.courierProviderId, table.externalShipmentId)
      .where(sql`${table.externalShipmentId} IS NOT NULL`),
    uniqueIndex('uq_shipments_active_outbound_order')
      .on(table.orderId)
      .where(sql`${table.shipmentDirection} = 'OUTBOUND' AND ${table.status} <> 'CANCELLED'`),
    index('idx_shipments_tenant_status_updated').on(
      table.tenantId,
      table.status,
      table.updatedAt.desc(),
    ),
    index('idx_shipments_tenant_created').on(table.tenantId, table.createdAt.desc()),
    index('idx_shipments_order_id').on(table.orderId),
    check('chk_shipments_cod_non_neg', sql`${table.codAmountMinor} >= 0`),
    pgPolicy('rls_shipments_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-077: shipment_events (TENANT_SCOPED, append-only)
export const shipmentEvents = pgTable(
  'shipment_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'cascade' }),
    rawStatus: varchar('raw_status', { length: 120 }).notNull(),
    normalizedStatus: shipmentStatusEnum('normalized_status').notNull(),
    description: text('description'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    source: varchar('source', { length: 24 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_shipment_events_shipment_occurred').on(table.shipmentId, table.occurredAt),
    pgPolicy('rls_shipment_events_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-078: courier_settlements (TENANT_SCOPED, append-only)
export const courierSettlements = pgTable(
  'courier_settlements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    courierProviderId: uuid('courier_provider_id')
      .notNull()
      .references(() => courierProviders.id, { onDelete: 'restrict' }),
    shipmentId: uuid('shipment_id').references(() => shipments.id, { onDelete: 'set null' }),
    settlementReference: varchar('settlement_reference', { length: 160 }).notNull(),
    codCollectedMinor: bigint('cod_collected_minor', { mode: 'number' }).notNull(),
    courierFeeMinor: bigint('courier_fee_minor', { mode: 'number' }).notNull(),
    netPayoutMinor: bigint('net_payout_minor', { mode: 'number' }).notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }).notNull(),
    reconciledBy: uuid('reconciled_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_courier_settlements_tenant_provider_ref').on(
      table.tenantId,
      table.courierProviderId,
      table.settlementReference,
    ),
    pgPolicy('rls_courier_settlements_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-079: return_requests (TENANT_SCOPED)
export const returnRequests = pgTable(
  'return_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    returnNumber: varchar('return_number', { length: 64 }).notNull(),
    requestType: varchar('request_type', { length: 20 }).notNull(),
    reasonCode: varchar('reason_code', { length: 60 }).notNull(),
    reasonDetails: text('reason_details'),
    status: returnStatusEnum('status').notNull(),
    pickupShipmentId: uuid('pickup_shipment_id').references(() => shipments.id, {
      onDelete: 'set null',
    }),
    receivedCondition: varchar('received_condition', { length: 40 }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_return_requests_tenant_number').on(table.tenantId, table.returnNumber),
    index('idx_return_requests_tenant_status_created').on(
      table.tenantId,
      table.status,
      table.createdAt.desc(),
    ),
    index('idx_return_requests_order').on(table.orderId),
    pgPolicy('rls_return_requests_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-080: return_items (TENANT_SCOPED)
export const returnItems = pgTable(
  'return_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequests.id, { onDelete: 'cascade' }),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'restrict' }),
    quantityRequested: integer('quantity_requested').notNull(),
    quantityReceived: integer('quantity_received'),
    restockApproved: boolean('restock_approved').notNull().default(false),
  },
  (table) => [
    index('idx_return_items_request').on(table.returnRequestId),
    check('chk_return_items_qty_pos', sql`${table.quantityRequested} > 0`),
    pgPolicy('rls_return_items_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-081: return_evidences (TENANT_SCOPED)
export const returnEvidences = pgTable(
  'return_evidences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequests.id, { onDelete: 'cascade' }),
    objectKey: text('object_key').notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull(),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_return_evidences_request').on(table.returnRequestId),
    pgPolicy('rls_return_evidences_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-082: return_approvals (TENANT_SCOPED, append-only)
export const returnApprovals = pgTable(
  'return_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequests.id, { onDelete: 'cascade' }),
    decision: varchar('decision', { length: 20 }).notNull(),
    decidedBy: uuid('decided_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    comments: text('comments'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_return_approvals_request').on(table.returnRequestId),
    pgPolicy('rls_return_approvals_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-083: refunds (TENANT_SCOPED)
export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequests.id, { onDelete: 'restrict' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    eligibleAmountMinor: bigint('eligible_amount_minor', { mode: 'number' }).notNull(),
    approvedAmountMinor: bigint('approved_amount_minor', { mode: 'number' }).notNull(),
    overrideUsed: boolean('override_used').notNull().default(false),
    overrideReason: text('override_reason'),
    method: varchar('method', { length: 30 }).notNull(),
    status: refundStatusEnum('status').notNull(),
    providerReference: varchar('provider_reference', { length: 255 }),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'restrict' }),
    executedBy: uuid('executed_by').references(() => users.id, { onDelete: 'restrict' }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_refunds_tenant_status').on(table.tenantId, table.status),
    index('idx_refunds_return').on(table.returnRequestId),
    check('chk_refunds_approved_non_neg', sql`${table.approvedAmountMinor} >= 0`),
    pgPolicy('rls_refunds_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-084: exchange_orders (TENANT_SCOPED)
export const exchangeOrders = pgTable(
  'exchange_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequests.id, { onDelete: 'restrict' }),
    replacementOrderId: uuid('replacement_order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    priceDifferenceMinor: bigint('price_difference_minor', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_exchange_orders_return_replacement').on(
      table.returnRequestId,
      table.replacementOrderId,
    ),
    pgPolicy('rls_exchange_orders_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
