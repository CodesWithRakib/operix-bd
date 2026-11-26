import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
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
import { conversations } from './inbox.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const platformInternalIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)`;

// DB-085: teams (PLATFORM_INTERNAL prerequisite for employees/Phase 13)
export const teams = pgTable(
  'teams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 120 }).notNull(),
    leadUserId: uuid('lead_user_id').references(() => users.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_teams_lower_name').on(sql`lower(${table.name})`),
    pgPolicy('platform_isolation_teams', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-086: employees (PLATFORM_INTERNAL prerequisite for employee_acknowledgments/Phase 13)
export const employees = pgTable(
  'employees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    employeeCode: varchar('employee_code', { length: 40 }).notNull(),
    department: varchar('department', { length: 80 }).notNull(),
    jobTitle: varchar('job_title', { length: 100 }).notNull(),
    managerUserId: uuid('manager_user_id').references(() => users.id, { onDelete: 'set null' }),
    employmentStatus: varchar('employment_status', { length: 24 }).notNull().default('ACTIVE'),
    joinedOn: date('joined_on').notNull(),
    terminatedOn: date('terminated_on'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_employees_user_id').on(table.userId),
    uniqueIndex('uq_employees_employee_code').on(table.employeeCode),
    check(
      'chk_employees_status',
      sql`${table.employmentStatus} IN ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED')`,
    ),
    pgPolicy('platform_isolation_employees', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-104: automation_workflows (TENANT_SCOPED)
export const automationWorkflows = pgTable(
  'automation_workflows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 160 }).notNull(),
    triggerEvent: varchar('trigger_event', { length: 80 }).notNull(),
    activeVersionId: uuid('active_version_id'),
    isEnabled: boolean('is_enabled').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_automation_workflows_tenant_trigger_enabled').on(
      table.tenantId,
      table.triggerEvent,
      table.isEnabled,
    ),
    pgPolicy('rls_automation_workflows_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-105: automation_versions (TENANT_SCOPED)
export const automationVersions = pgTable(
  'automation_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => automationWorkflows.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    definitionJson: jsonb('definition_json').$type<Record<string, unknown>>().notNull(),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    activatedBy: uuid('activated_by').references(() => users.id, { onDelete: 'set null' }),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_automation_versions_workflow_version').on(table.workflowId, table.version),
    check(
      'chk_automation_versions_status',
      sql`${table.status} IN ('DRAFT', 'ACTIVE', 'ARCHIVED')`,
    ),
    pgPolicy('rls_automation_versions_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-106: automation_runs (TENANT_SCOPED)
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    workflowVersionId: uuid('workflow_version_id')
      .notNull()
      .references(() => automationVersions.id, { onDelete: 'restrict' }),
    triggerEventId: uuid('trigger_event_id').notNull(),
    depth: smallint('depth').notNull().default(1),
    status: varchar('status', { length: 24 }).notNull(),
    inputSnapshot: jsonb('input_snapshot').$type<Record<string, unknown>>().notNull(),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_automation_runs_tenant_status_started').on(
      table.tenantId,
      table.status,
      table.startedAt,
    ),
    check('chk_automation_runs_depth', sql`${table.depth} BETWEEN 1 AND 5`),
    check(
      'chk_automation_runs_status',
      sql`${table.status} IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD_LETTERED')`,
    ),
    pgPolicy('rls_automation_runs_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-107: automation_run_steps (TENANT_SCOPED)
export const automationRunSteps = pgTable(
  'automation_run_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    stepIndex: smallint('step_index').notNull(),
    actionType: varchar('action_type', { length: 60 }).notNull(),
    status: varchar('status', { length: 24 }).notNull(),
    outputSnapshot: jsonb('output_snapshot').$type<Record<string, unknown>>(),
    errorMessage: text('error_message'),
    executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_automation_run_steps_run_step').on(table.runId, table.stepIndex),
    pgPolicy('rls_automation_run_steps_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-108: ai_prompt_logs (TENANT_SCOPED)
export const aiPromptLogs = pgTable(
  'ai_prompt_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    taskType: varchar('task_type', { length: 40 }).notNull(),
    provider: varchar('provider', { length: 40 }).notNull(),
    model: varchar('model', { length: 80 }).notNull(),
    promptVersion: varchar('prompt_version', { length: 32 }).notNull(),
    piiRedacted: boolean('pii_redacted').notNull().default(true),
    outputText: text('output_text'),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    wasEdited: boolean('was_edited'),
    latencyMs: integer('latency_ms').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_ai_prompt_logs_tenant_created').on(table.tenantId, table.createdAt),
    pgPolicy('rls_ai_prompt_logs_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-109: knowledge_categories (TENANT_SCOPED with nullable tenant_id for INTERNAL_ONLY)
export const knowledgeCategories = pgTable(
  'knowledge_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    visibility: varchar('visibility', { length: 24 }).notNull(),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_knowledge_categories_tenant_visibility').on(table.tenantId, table.visibility),
    check(
      'chk_knowledge_categories_visibility',
      sql`${table.visibility} IN ('INTERNAL_ONLY', 'TENANT_SHARED')`,
    ),
    pgPolicy('rls_knowledge_categories_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-110: knowledge_articles (TENANT_SCOPED with nullable tenant_id for INTERNAL_ONLY)
export const knowledgeArticles = pgTable(
  'knowledge_articles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => knowledgeCategories.id, { onDelete: 'restrict' }),
    title: varchar('title', { length: 255 }).notNull(),
    visibility: varchar('visibility', { length: 24 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    currentVersionId: uuid('current_version_id'),
    requiresAcknowledgment: boolean('requires_acknowledgment').notNull().default(false),
    reviewDueAt: date('review_due_at'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_knowledge_articles_tenant_status_visibility').on(
      table.tenantId,
      table.status,
      table.visibility,
    ),
    check(
      'chk_knowledge_articles_visibility',
      sql`${table.visibility} IN ('INTERNAL_ONLY', 'TENANT_SHARED')`,
    ),
    check(
      'chk_knowledge_articles_status',
      sql`${table.status} IN ('DRAFT', 'PUBLISHED', 'RETIRED')`,
    ),
    pgPolicy('rls_knowledge_articles_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-111: knowledge_versions (TENANT_SCOPED with nullable tenant_id + GIN search_vector)
export const knowledgeVersions = pgTable(
  'knowledge_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    articleId: uuid('article_id')
      .notNull()
      .references(() => knowledgeArticles.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    bodyMarkdown: text('body_markdown').notNull(),
    tags: jsonb('tags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    searchVector: tsvector('search_vector'),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_knowledge_versions_article_version').on(table.articleId, table.version),
    index('idx_knowledge_versions_search_vector').using('gin', table.searchVector),
    pgPolicy('rls_knowledge_versions_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-112: employee_acknowledgments (PLATFORM_INTERNAL, append-only)
export const employeeAcknowledgments = pgTable(
  'employee_acknowledgments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    articleVersionId: uuid('article_version_id')
      .notNull()
      .references(() => knowledgeVersions.id, { onDelete: 'cascade' }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_employee_acknowledgments_emp_ver').on(
      table.employeeId,
      table.articleVersionId,
    ),
  ],
);
