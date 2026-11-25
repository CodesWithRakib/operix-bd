import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
import { channelTypeEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-052: customers (TENANT_SCOPED, encrypted PII + HMAC blind-index search)
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    displayName: varchar('display_name', { length: 255 }).notNull(),
    primaryPhoneEncrypted: text('primary_phone_encrypted'),
    phoneMasked: varchar('phone_masked', { length: 24 }),
    phoneSearchHash: varchar('phone_search_hash', { length: 128 }),
    emailEncrypted: text('email_encrypted'),
    defaultDistrict: varchar('default_district', { length: 80 }),
    defaultArea: varchar('default_area', { length: 120 }),
    defaultAddressEncrypted: text('default_address_encrypted'),
    totalOrdersCount: integer('total_orders_count').notNull().default(0),
    rtoCount: integer('rto_count').notNull().default(0),
    notes: text('notes'),
    mergedIntoCustomerId: uuid('merged_into_customer_id').references(
      (): AnyPgColumn => customers.id,
      { onDelete: 'set null' },
    ),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_customers_tenant_phone_hash').on(table.tenantId, table.phoneSearchHash),
    index('idx_customers_tenant_created').on(table.tenantId, table.createdAt),
    uniqueIndex('uq_customers_tenant_active_phone_hash')
      .on(table.tenantId, table.phoneSearchHash)
      .where(sql`deleted_at IS NULL AND phone_search_hash IS NOT NULL`),
    pgPolicy('rls_customers_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-053: customer_identities (TENANT_SCOPED, links external Messenger/IG/WA/Widget IDs)
export const customerIdentities = pgTable(
  'customer_identities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    channel: channelTypeEnum('channel').notNull(),
    externalUserId: varchar('external_user_id', { length: 255 }).notNull(),
    displayName: varchar('display_name', { length: 255 }),
    avatarUrl: text('avatar_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_customer_identities_tenant_channel_ext').on(
      table.tenantId,
      table.channel,
      table.externalUserId,
    ),
    index('idx_customer_identities_customer_id').on(table.customerId),
    pgPolicy('rls_customer_identities_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
