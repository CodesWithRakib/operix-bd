import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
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
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR (tenant_id IS NOT NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-048: channel_credentials (TENANT_SCOPED, AES-256-GCM encrypted OAuth/system tokens)
export const channelCredentials = pgTable(
  'channel_credentials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 40 }).notNull(),
    secretRef: varchar('secret_ref', { length: 255 }),
    encryptedTokenPayload: text('encrypted_token_payload').notNull(),
    keyVersion: smallint('key_version').notNull().default(1),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_channel_credentials_tenant_provider').on(table.tenantId, table.provider),
    pgPolicy('rls_channel_credentials_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-049: webhook_events (SYSTEM_INFRA with dual-scope RLS for deduplication & platform telemetry)
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: varchar('provider', { length: 40 }).notNull(),
    externalEventId: varchar('external_event_id', { length: 255 }).notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    signatureValid: boolean('signature_valid').notNull(),
    payloadSanitized: jsonb('payload_sanitized').notNull(),
    status: varchar('status', { length: 24 }).notNull().default('RECEIVED'),
    errorMessage: text('error_message'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_webhook_events_provider_ext_id').on(table.provider, table.externalEventId),
    index('idx_webhook_events_status_received').on(table.status, table.receivedAt),
    pgPolicy('rls_webhook_events_dual_scope', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);
