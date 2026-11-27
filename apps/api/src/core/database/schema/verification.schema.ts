import type { AdvisoryRiskFlagDto } from '@operix/contracts';
import { sql } from 'drizzle-orm';
import {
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
import { orders } from './catalog-orders.schema.js';
import { verificationOutcomeEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-070: verification_tasks (TENANT_SCOPED)
export const verificationTasks = pgTable(
  'verification_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    attemptCount: smallint('attempt_count').notNull().default(0),
    advisoryRiskFlags: jsonb('advisory_risk_flags')
      .$type<AdvisoryRiskFlagDto[]>()
      .notNull()
      .default([]),
    nextCallbackAt: timestamp('next_callback_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_verification_tasks_order_id').on(table.orderId),
    index('idx_verification_tasks_tenant_status_cb').on(
      table.tenantId,
      table.status,
      table.nextCallbackAt,
    ),
    index('idx_verification_tasks_tenant_assignee_status').on(
      table.tenantId,
      table.assignedUserId,
      table.status,
    ),
    check('chk_verification_tasks_attempt_non_neg', sql`${table.attemptCount} >= 0`),
    check(
      'chk_verification_tasks_status',
      sql`${table.status} IN ('PENDING', 'IN_PROGRESS', 'CALLBACK_SCHEDULED', 'CONFIRMED', 'CANCELLED', 'ESCALATED')`,
    ),
    pgPolicy('tenant_isolation_verification_tasks', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-071: verification_attempts (TENANT_SCOPED, Append-only)
export const verificationAttempts = pgTable(
  'verification_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    verificationTaskId: uuid('verification_task_id')
      .notNull()
      .references(() => verificationTasks.id, { onDelete: 'restrict' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    outcome: verificationOutcomeEnum('outcome').notNull(),
    notes: text('notes'),
    durationSeconds: integer('duration_seconds'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_verification_attempts_task_created').on(table.verificationTaskId, table.createdAt),
    index('idx_verification_attempts_order_created').on(table.orderId, table.createdAt),
    check(
      'chk_verification_attempts_duration_non_neg',
      sql`${table.durationSeconds} >= 0 OR ${table.durationSeconds} IS NULL`,
    ),
    pgPolicy('tenant_isolation_verification_attempts', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-072: callback_schedules (TENANT_SCOPED)
export const callbackSchedules = pgTable(
  'callback_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    verificationTaskId: uuid('verification_task_id')
      .notNull()
      .references(() => verificationTasks.id, { onDelete: 'cascade' }),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('PENDING'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_callback_schedules_status_for').on(table.status, table.scheduledFor),
    index('idx_callback_schedules_task_for').on(table.verificationTaskId, table.scheduledFor),
    check(
      'chk_callback_schedules_status',
      sql`${table.status} IN ('PENDING', 'TRIGGERED', 'COMPLETED', 'CANCELLED')`,
    ),
    pgPolicy('tenant_isolation_callback_schedules', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
