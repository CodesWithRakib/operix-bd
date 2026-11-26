import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { deliveryStatusEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const notificationDualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR recipient_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const notificationDeliveryDualScopeCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
  OR EXISTS (
    SELECT 1 FROM notifications n
    WHERE n.id = notification_deliveries.notification_id
      AND n.recipient_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  )
)`;

const templateReadOrTenantCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id IS NULL
  OR current_setting('app.platform_scope', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-100: notifications (TENANT_SCOPED with nullable tenant_id, deduplicated by recipient+dedup_key)
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 60 }).notNull().default('GENERAL'),
    severity: varchar('severity', { length: 16 }).notNull().default('NORMAL'),
    eventKey: varchar('event_key', { length: 80 }).notNull().default('general.alert'),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),
    actionUrl: text('action_url'),
    dedupKey: varchar('dedup_key', { length: 160 }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_notifications_recipient_dedup')
      .on(table.recipientUserId, table.dedupKey)
      .where(sql`${table.dedupKey} IS NOT NULL`),
    index('idx_notifications_recipient_read_created').on(
      table.recipientUserId,
      table.readAt,
      table.createdAt,
    ),
    pgPolicy('rls_notifications_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: notificationDualScopeIsolationCheck,
      withCheck: notificationDualScopeIsolationCheck,
    }),
  ],
);

// DB-101: notification_templates (GLOBAL_REFERENCE + optional per-tenant overrides, localized en/bn)
export const notificationTemplates = pgTable(
  'notification_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    eventKey: varchar('event_key', { length: 80 }).notNull(),
    channel: varchar('channel', { length: 24 }).notNull(),
    locale: varchar('locale', { length: 5 }).notNull(),
    subject: text('subject'),
    bodyTemplate: text('body_template').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_notification_templates_scope_key').on(
      sql`COALESCE(${table.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      table.eventKey,
      table.channel,
      table.locale,
    ),
    pgPolicy('rls_notification_templates_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: templateReadOrTenantCheck,
      withCheck: templateReadOrTenantCheck,
    }),
  ],
);

// DB-102: notification_deliveries (TENANT_SCOPED with nullable tenant_id, append-only telemetry)
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 24 }).notNull(),
    provider: varchar('provider', { length: 40 }).notNull(),
    providerMessageId: varchar('provider_message_id', { length: 255 }),
    status: deliveryStatusEnum('status').notNull(),
    errorMessage: text('error_message'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_notification_deliveries_notification').on(table.notificationId),
    index('idx_notification_deliveries_status_created').on(table.status, table.createdAt),
    pgPolicy('rls_notification_deliveries_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: notificationDeliveryDualScopeCheck,
      withCheck: notificationDeliveryDualScopeCheck,
    }),
  ],
);

// DB-103: notification_preferences (SYSTEM_INFRA per-user category preferences & quiet hours)
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 60 }).notNull(),
    inAppEnabled: boolean('in_app_enabled').notNull().default(true),
    emailEnabled: boolean('email_enabled').notNull().default(true),
    pushEnabled: boolean('push_enabled').notNull().default(false),
    quietHoursStart: time('quiet_hours_start'),
    quietHoursEnd: time('quiet_hours_end'),
    pushSubscriptionJson: jsonb('push_subscription_json').$type<Record<string, unknown> | null>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_notification_preferences_user_category').on(table.userId, table.category),
  ],
);
