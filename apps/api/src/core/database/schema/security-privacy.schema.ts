import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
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
