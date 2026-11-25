import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { channelConnections } from './inbox.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-050: chat_widget_configs (TENANT_SCOPED)
export const chatWidgetConfigs = pgTable(
  'chat_widget_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    widgetKey: varchar('widget_key', { length: 64 }).notNull(),
    channelConnectionId: uuid('channel_connection_id')
      .notNull()
      .references(() => channelConnections.id, { onDelete: 'restrict' }),
    allowedOrigins: jsonb('allowed_origins')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    brandColor: varchar('brand_color', { length: 16 }).notNull().default('#0F172A'),
    welcomeMessageBn: text('welcome_message_bn').notNull(),
    welcomeMessageEn: text('welcome_message_en').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_chat_widget_configs_tenant_id').on(table.tenantId),
    uniqueIndex('uq_chat_widget_configs_widget_key').on(table.widgetKey),
    pgPolicy('rls_chat_widget_configs_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-051: chat_widget_visitors (TENANT_SCOPED)
export const chatWidgetVisitors = pgTable(
  'chat_widget_visitors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    visitorTokenId: varchar('visitor_token_id', { length: 128 }).notNull(),
    displayName: varchar('display_name', { length: 120 }),
    phoneEncrypted: text('phone_encrypted'),
    consentGiven: boolean('consent_given').notNull().default(false),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_chat_widget_visitors_tenant_token').on(table.tenantId, table.visitorTokenId),
    index('idx_chat_widget_visitors_last_seen').on(table.tenantId, table.lastSeenAt),
    pgPolicy('rls_chat_widget_visitors_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
