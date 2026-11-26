import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-121: feature_flags (GLOBAL_REFERENCE)
export const featureFlags = pgTable(
  'feature_flags',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    flagKey: varchar('flag_key', { length: 80 }).notNull(),
    description: text('description').notNull(),
    defaultEnabled: boolean('default_enabled').notNull().default(false),
    tenantOverrides: jsonb('tenant_overrides')
      .$type<Record<string, boolean>>()
      .notNull()
      .default({}),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_feature_flags_key').on(table.flagKey)],
);

// DB-122: integration_configs (GLOBAL_REFERENCE)
export const integrationConfigs = pgTable(
  'integration_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: varchar('provider', { length: 60 }).notNull(),
    configJson: jsonb('config_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    healthStatus: varchar('health_status', { length: 24 }).notNull().default('UNKNOWN'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_integration_configs_provider').on(table.provider)],
);

// DB-123: job_failures (SYSTEM_INFRA with dual-scope RLS)
export const jobFailures = pgTable(
  'job_failures',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    queueName: varchar('queue_name', { length: 80 }).notNull(),
    jobId: varchar('job_id', { length: 120 }).notNull(),
    jobName: varchar('job_name', { length: 120 }).notNull(),
    tenantId: uuid('tenant_id'),
    payloadSanitized: jsonb('payload_sanitized')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    errorMessage: text('error_message').notNull(),
    attemptsMade: integer('attempts_made').notNull().default(1),
    status: varchar('status', { length: 24 }).notNull().default('DEAD_LETTERED'),
    retriedBy: uuid('retried_by').references(() => users.id, { onDelete: 'set null' }),
    retryReason: text('retry_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_job_failures_queue_status_created').on(
      table.queueName,
      table.status,
      table.createdAt.desc(),
    ),
    pgPolicy('rls_job_failures_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-124: backup_records (SYSTEM_INFRA, append-only)
export const backupRecords = pgTable(
  'backup_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    backupType: varchar('backup_type', { length: 30 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    rpoMinutes: integer('rpo_minutes'),
    rtoMinutes: integer('rto_minutes'),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_backup_records_executed').on(table.executedAt.desc())],
);
