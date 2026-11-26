import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { tenants } from './tenants-infra.schema.js';

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-120: report_exports (TENANT_SCOPED, nullable tenant_id for global platform exports)
export const reportExports = pgTable(
  'report_exports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    reportKey: varchar('report_key', { length: 64 }).notNull(),
    format: varchar('format', { length: 10 }).notNull(),
    filtersJson: jsonb('filters_json').$type<Record<string, unknown>>().notNull(),
    status: varchar('status', { length: 20 }).notNull().default('QUEUED'),
    rowCount: integer('row_count').notNull().default(0),
    objectKey: text('object_key'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    errorMessage: text('error_message'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_report_exports_tenant_req_created').on(
      table.tenantId,
      table.requestedBy,
      table.createdAt.desc(),
    ),
    index('idx_report_exports_status_expires').on(table.status, table.expiresAt),
    check(
      'chk_report_exports_format',
      sql`${table.format} IN ('CSV', 'XLSX', 'PDF')`,
    ),
    check(
      'chk_report_exports_status',
      sql`${table.status} IN ('QUEUED', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED')`,
    ),
    pgPolicy('rls_report_exports_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);
