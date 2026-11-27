import type { PermissionKey } from '@operix/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { users } from './auth-rbac.schema.js';
import { customers } from './customers.schema.js';
import { tenants } from './tenants-infra.schema.js';

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-113: consent_records (TENANT_SCOPED with nullable tenant_id, append-only opt-in/revocation ledger)
export const consentRecords = pgTable(
  'consent_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    subjectType: varchar('subject_type', { length: 30 }).notNull(),
    subjectId: uuid('subject_id').notNull(),
    consentType: varchar('consent_type', { length: 60 }).notNull(),
    granted: boolean('granted').notNull(),
    evidenceRef: text('evidence_ref'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_consent_records_tenant_subject').on(
      table.tenantId,
      table.subjectType,
      table.subjectId,
    ),
    pgPolicy('rls_consent_records_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-114: data_requests (TENANT_SCOPED with nullable tenant_id, maker-checker enforced)
export const dataRequests = pgTable(
  'data_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    requestType: varchar('request_type', { length: 20 }).notNull(),
    subjectCustomerId: uuid('subject_customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    status: varchar('status', { length: 24 }).notNull().default('REQUESTED'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'restrict' }),
    exportObjectKey: text('export_object_key'),
    reason: text('reason').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_data_requests_tenant_status').on(table.tenantId, table.status, table.createdAt.desc()),
    check('chk_data_requests_type', sql`${table.requestType} IN ('EXPORT', 'DELETION')`),
    check(
      'chk_data_requests_status',
      sql`${table.status} IN ('REQUESTED', 'APPROVED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'FAILED')`,
    ),
    check(
      'chk_data_requests_maker_checker',
      sql`${table.approvedBy} IS NULL OR ${table.requestedBy} <> ${table.approvedBy}`,
    ),
    pgPolicy('rls_data_requests_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-115: api_keys (TENANT_SCOPED with nullable tenant_id, SHA-256 hashed secret)
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    keyPrefix: varchar('key_prefix', { length: 16 }).notNull(),
    keyHash: varchar('key_hash', { length: 128 }).notNull(),
    permissions: jsonb('permissions').$type<PermissionKey[]>().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_api_keys_key_hash').on(table.keyHash),
    index('idx_api_keys_tenant_created').on(table.tenantId, table.createdAt.desc()),
    pgPolicy('rls_api_keys_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);
