import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { priorityLevelEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';
import { tasks } from './workforce-tasks.schema.js';

export interface QaChecklistCriterionRecord {
  key: string;
  label: string;
  maxScore: number;
  criticalFail: boolean;
}

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-094: qa_templates (TENANT_SCOPED with nullable tenant_id for global templates)
export const qaTemplates = pgTable(
  'qa_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 160 }).notNull(),
    reviewTarget: varchar('review_target', { length: 30 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_qa_templates_tenant_target').on(table.tenantId, table.reviewTarget),
    check(
      'chk_qa_templates_review_target',
      sql`${table.reviewTarget} IN ('CONVERSATION', 'ORDER', 'COD_CALL')`,
    ),
    pgPolicy('rls_qa_templates_dual_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-095: qa_checklists (TENANT_SCOPED with nullable tenant_id; immutable once published)
export const qaChecklists = pgTable(
  'qa_checklists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => qaTemplates.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    criteria: jsonb('criteria').$type<QaChecklistCriterionRecord[]>().notNull(),
    passThreshold: smallint('pass_threshold').notNull().default(80),
    isPublished: boolean('is_published').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_qa_checklists_template_version').on(table.templateId, table.version),
    check('chk_qa_checklists_pass_threshold', sql`${table.passThreshold} BETWEEN 1 AND 100`),
    pgPolicy('rls_qa_checklists_dual_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-096: qa_reviews (TENANT_SCOPED, immutable once submitted except acknowledged_at)
export const qaReviews = pgTable(
  'qa_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    checklistId: uuid('checklist_id')
      .notNull()
      .references(() => qaChecklists.id, { onDelete: 'restrict' }),
    targetType: varchar('target_type', { length: 30 }).notNull(),
    targetId: uuid('target_id').notNull(),
    reviewedUserId: uuid('reviewed_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reviewerUserId: uuid('reviewer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    totalScore: smallint('total_score').notNull(),
    passed: boolean('passed').notNull(),
    severity: varchar('severity', { length: 20 }).notNull().default('LOW'),
    feedback: text('feedback'),
    reworkTaskId: uuid('rework_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_qa_reviews_tenant_reviewed_created').on(
      table.tenantId,
      table.reviewedUserId,
      table.createdAt,
    ),
    check('chk_qa_reviews_target_type', sql`${table.targetType} IN ('CONVERSATION', 'ORDER', 'COD_CALL')`),
    check('chk_qa_reviews_total_score', sql`${table.totalScore} BETWEEN 0 AND 100`),
    check('chk_qa_reviews_severity', sql`${table.severity} IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')`),
    check('chk_qa_reviews_no_self_review', sql`${table.reviewedUserId} <> ${table.reviewerUserId}`),
    pgPolicy('tenant_isolation_qa_reviews', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-097: qa_review_items (TENANT_SCOPED)
export const qaReviewItems = pgTable(
  'qa_review_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => qaReviews.id, { onDelete: 'cascade' }),
    criterionKey: varchar('criterion_key', { length: 64 }).notNull(),
    score: smallint('score').notNull(),
    maxScore: smallint('max_score').notNull(),
    evidenceNote: text('evidence_note'),
  },
  (table) => [
    index('idx_qa_review_items_review').on(table.reviewId),
    check('chk_qa_review_items_score_range', sql`${table.score} >= 0 AND ${table.score} <= ${table.maxScore}`),
    pgPolicy('tenant_isolation_qa_review_items', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-098: sla_policies (TENANT_SCOPED)
export const slaPolicies = pgTable(
  'sla_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    targetType: varchar('target_type', { length: 30 }).notNull(),
    priority: priorityLevelEnum('priority').notNull().default('NORMAL'),
    firstResponseMinutes: integer('first_response_minutes').notNull(),
    resolutionMinutes: integer('resolution_minutes').notNull(),
    useBusinessHours: boolean('use_business_hours').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_sla_policies_tenant_target_priority').on(
      table.tenantId,
      table.targetType,
      table.priority,
    ),
    check(
      'chk_sla_policies_target_type',
      sql`${table.targetType} IN ('INBOX_FRT', 'INBOX_RT', 'COD_VERIFY', 'SUPPORT_TICKET')`,
    ),
    check(
      'chk_sla_policies_positive_minutes',
      sql`${table.firstResponseMinutes} > 0 AND ${table.resolutionMinutes} > 0`,
    ),
    pgPolicy('tenant_isolation_sla_policies', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-099: sla_events (TENANT_SCOPED, append-only)
export const slaEvents = pgTable(
  'sla_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => slaPolicies.id, { onDelete: 'restrict' }),
    entityType: varchar('entity_type', { length: 40 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    eventType: varchar('event_type', { length: 30 }).notNull(),
    elapsedBusinessMinutes: integer('elapsed_business_minutes').notNull().default(0),
    overrideReason: text('override_reason'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sla_events_tenant_entity_occurred').on(
      table.tenantId,
      table.entityType,
      table.entityId,
      table.occurredAt,
    ),
    check(
      'chk_sla_events_event_type',
      sql`${table.eventType} IN ('STARTED', 'PAUSED', 'RESUMED', 'WARNING', 'BREACHED', 'MET', 'OVERRIDDEN')`,
    ),
    pgPolicy('tenant_isolation_sla_events', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
