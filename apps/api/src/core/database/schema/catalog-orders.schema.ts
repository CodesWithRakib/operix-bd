import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { customers } from './customers.schema.js';
import { channelTypeEnum, orderStatusEnum, paymentMethodEnum } from './enums.schema.js';
import { conversations } from './inbox.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

export interface StoredShippingAddressSnapshot {
  recipientName: string;
  phoneMasked: string;
  phoneEncrypted: string;
  district: string;
  area: string;
  addressLineEncrypted: string;
}

// DB-061: product_categories (TENANT_SCOPED)
export const productCategories = pgTable(
  'product_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => productCategories.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_product_categories_tenant_name_lower').on(
      table.tenantId,
      sql`LOWER(${table.name})`,
    ),
    pgPolicy('rls_product_categories_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-062: products (TENANT_SCOPED)
export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_products_tenant_active_created').on(
      table.tenantId,
      table.isActive,
      table.createdAt.desc(),
    ),
    pgPolicy('rls_products_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-063: product_variants (TENANT_SCOPED)
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    sku: varchar('sku', { length: 100 }).notNull(),
    variantName: varchar('variant_name', { length: 150 }).notNull(),
    sellingPriceMinor: bigint('selling_price_minor', { mode: 'number' }).notNull(),
    costPriceMinor: bigint('cost_price_minor', { mode: 'number' }),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    stockQuantity: integer('stock_quantity').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    isActive: boolean('is_active').notNull().default(true),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_product_variants_tenant_sku')
      .on(table.tenantId, table.sku)
      .where(sql`${table.deletedAt} IS NULL`),
    index('idx_product_variants_product').on(table.productId),
    check(
      'chk_product_variants_non_neg',
      sql`${table.sellingPriceMinor} >= 0 AND (${table.costPriceMinor} IS NULL OR ${table.costPriceMinor} >= 0) AND ${table.stockQuantity} >= 0 AND ${table.lowStockThreshold} >= 0`,
    ),
    pgPolicy('rls_product_variants_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-064: product_images (TENANT_SCOPED)
export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    objectKey: text('object_key').notNull(),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_product_images_product').on(table.productId),
    pgPolicy('rls_product_images_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-065: inventory_movements (TENANT_SCOPED, append-only)
export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    movementType: varchar('movement_type', { length: 30 }).notNull(),
    quantityDelta: integer('quantity_delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    referenceType: varchar('reference_type', { length: 40 }),
    referenceId: uuid('reference_id'),
    reason: text('reason').notNull(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_inventory_movements_tenant_variant_created').on(
      table.tenantId,
      table.variantId,
      table.createdAt.desc(),
    ),
    check(
      'chk_inventory_movements_balance',
      sql`${table.balanceAfter} >= 0 AND ${table.quantityDelta} <> 0`,
    ),
    pgPolicy('rls_inventory_movements_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-066: orders (TENANT_SCOPED)
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderNumber: varchar('order_number', { length: 64 }).notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    sourceConversationId: uuid('source_conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    sourceChannel: channelTypeEnum('source_channel'),
    status: orderStatusEnum('status').notNull(),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull().default(0),
    deliveryFeeMinor: bigint('delivery_fee_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    codCollectibleMinor: bigint('cod_collectible_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    shippingAddressSnapshot: jsonb('shipping_address_snapshot')
      .$type<StoredShippingAddressSnapshot>()
      .notNull(),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_orders_tenant_order_number').on(table.tenantId, table.orderNumber),
    index('idx_orders_tenant_status_created').on(
      table.tenantId,
      table.status,
      table.createdAt.desc(),
    ),
    index('idx_orders_tenant_created').on(table.tenantId, table.createdAt.desc()),
    index('idx_orders_tenant_customer_created').on(
      table.tenantId,
      table.customerId,
      table.createdAt.desc(),
    ),
    index('idx_orders_source_conversation').on(table.tenantId, table.sourceConversationId),
    index('idx_orders_tenant_assigned_created').on(
      table.tenantId,
      table.assignedUserId,
      table.createdAt.desc(),
    ),
    check(
      'chk_orders_amounts_non_neg',
      sql`${table.subtotalMinor} >= 0 AND ${table.discountMinor} >= 0 AND ${table.deliveryFeeMinor} >= 0 AND ${table.totalMinor} >= 0 AND ${table.codCollectibleMinor} >= 0 AND ${table.discountMinor} <= ${table.subtotalMinor}`,
    ),
    pgPolicy('rls_orders_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-067: order_items (TENANT_SCOPED)
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    productNameSnapshot: varchar('product_name_snapshot', { length: 255 }).notNull(),
    variantNameSnapshot: varchar('variant_name_snapshot', { length: 150 }).notNull(),
    skuSnapshot: varchar('sku_snapshot', { length: 100 }).notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_order_items_order').on(table.orderId),
    check(
      'chk_order_items_qty_price',
      sql`${table.quantity} > 0 AND ${table.unitPriceMinor} >= 0 AND ${table.lineTotalMinor} >= 0`,
    ),
    pgPolicy('rls_order_items_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-068: order_status_history (TENANT_SCOPED, append-only)
export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    fromStatus: orderStatusEnum('from_status'),
    toStatus: orderStatusEnum('to_status').notNull(),
    changedBy: uuid('changed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_order_status_history_order_created').on(table.orderId, table.createdAt),
    pgPolicy('rls_order_status_history_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-069: order_notes (TENANT_SCOPED)
export const orderNotes = pgTable(
  'order_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    isClientVisible: boolean('is_client_visible').notNull().default(false),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_order_notes_order_created').on(table.orderId, table.createdAt),
    pgPolicy('rls_order_notes_tenant_isolation', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
