import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  inet,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenantStatusEnum } from './enums.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-007: tenants (GLOBAL_REFERENCE)
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 180 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    status: tenantStatusEnum('status').notNull().default('PENDING_SETUP'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('Asia/Dhaka'),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    locale: varchar('locale', { length: 5 }).notNull().default('bn'),
    orderSeqCounter: integer('order_seq_counter').notNull().default(0),
    returnSeqCounter: integer('return_seq_counter').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_tenants_slug').on(table.slug),
    index('idx_tenants_status').on(table.status),
  ],
);

// DB-009: tenant_settings (TENANT_SCOPED)
export const tenantSettings = pgTable(
  'tenant_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    codVerificationRequired: boolean('cod_verification_required').notNull().default(true),
    codMaxAttempts: smallint('cod_max_attempts').notNull().default(3),
    portalShowConversations: boolean('portal_show_conversations').notNull().default(true),
    aiEnabled: boolean('ai_enabled').notNull().default(false),
    aiPiiRedaction: boolean('ai_pii_redaction').notNull().default(true),
    refundClientApprovalThresholdMinor: bigint('refund_client_approval_threshold_minor', {
      mode: 'number',
    })
      .notNull()
      .default(0),
    cancelClientApprovalThresholdMinor: bigint('cancel_client_approval_threshold_minor', {
      mode: 'number',
    })
      .notNull()
      .default(500000),
    requireMfaForMembers: boolean('require_mfa_for_members').notNull().default(false),
    retentionDaysMessages: integer('retention_days_messages').notNull().default(730),
    updatedBy: uuid('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_tenant_settings_tenant_id').on(table.tenantId),
    pgPolicy('tenant_isolation_tenant_settings', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-010: tenant_business_hours (TENANT_SCOPED)
export const tenantBusinessHours = pgTable(
  'tenant_business_hours',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    dayOfWeek: smallint('day_of_week').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    openTime: time('open_time').notNull(),
    closeTime: time('close_time').notNull(),
  },
  (table) => [
    uniqueIndex('uq_tenant_business_hours_tenant_day').on(table.tenantId, table.dayOfWeek),
    check('chk_tenant_business_hours_day', sql`${table.dayOfWeek} BETWEEN 0 AND 6`),
    pgPolicy('tenant_isolation_tenant_business_hours', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-011: tenant_holidays (TENANT_SCOPED)
export const tenantHolidays = pgTable(
  'tenant_holidays',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    holidayDate: date('holiday_date').notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_tenant_holidays_tenant_date').on(table.tenantId, table.holidayDate),
    pgPolicy('tenant_isolation_tenant_holidays', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-017: idempotency_keys (SYSTEM_INFRA)
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id'),
    userId: uuid('user_id'),
    routeKey: varchar('route_key', { length: 160 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    responseStatus: smallint('response_status'),
    responseBody: jsonb('response_body'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_idempotency_scope_route_key').on(
      sql`COALESCE(${table.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      table.routeKey,
      table.idempotencyKey,
    ),
    index('idx_idempotency_keys_expires_at').on(table.expiresAt),
  ],
);

// DB-018: outbox_events (SYSTEM_INFRA)
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id'),
    aggregateType: varchar('aggregate_type', { length: 80 }).notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventName: varchar('event_name', { length: 120 }).notNull(),
    queueName: varchar('queue_name', { length: 80 }),
    payload: jsonb('payload').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('PENDING'),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_outbox_events_status_created').on(table.status, table.createdAt)],
);

// DB-019: audit_logs (TENANT_SCOPED dual-scope, append-only)
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    actorUserId: uuid('actor_user_id'),
    actorType: varchar('actor_type', { length: 32 }).notNull(),
    action: varchar('action', { length: 160 }).notNull(),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: uuid('entity_id'),
    beforeData: jsonb('before_data'),
    afterData: jsonb('after_data'),
    reason: text('reason'),
    requestId: varchar('request_id', { length: 100 }),
    ipAddress: inet('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_logs_tenant_created').on(table.tenantId, table.createdAt),
    index('idx_audit_logs_entity_created').on(table.entityType, table.entityId, table.createdAt),
    index('idx_audit_logs_actor_created').on(table.actorUserId, table.createdAt),
    pgPolicy('tenant_isolation_audit_logs', {
      for: 'all',
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-020: security_events (SYSTEM_INFRA, append-only)
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id'),
    userId: uuid('user_id'),
    eventType: varchar('event_type', { length: 80 }).notNull(),
    severity: varchar('severity', { length: 16 }).notNull(),
    details: jsonb('details').notNull(),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_security_events_type_created').on(table.eventType, table.createdAt),
    index('idx_security_events_severity_created').on(table.severity, table.createdAt),
  ],
);
