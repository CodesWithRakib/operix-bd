import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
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
import { channelCredentials } from './channels.schema.js';
import { customers } from './customers.schema.js';
import {
  channelTypeEnum,
  connectionStatusEnum,
  conversationStatusEnum,
  deliveryStatusEnum,
  messageDirectionEnum,
  messageSenderTypeEnum,
  messageTypeEnum,
  priorityLevelEnum,
} from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-047: channel_connections (TENANT_SCOPED base entity required by DB-054 FK; OAuth credentials attach in Phase 07)
export const channelConnections = pgTable(
  'channel_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channel: channelTypeEnum('channel').notNull(),
    externalAccountId: varchar('external_account_id', { length: 255 }).notNull(),
    displayName: varchar('display_name', { length: 255 }).notNull(),
    status: connectionStatusEnum('status').notNull().default('ACTIVE'),
    credentialId: uuid('credential_id').references(() => channelCredentials.id, {
      onDelete: 'set null',
    }),
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_channel_connections_channel_ext').on(table.channel, table.externalAccountId),
    index('idx_channel_connections_tenant_channel_status').on(
      table.tenantId,
      table.channel,
      table.status,
    ),
    pgPolicy('rls_channel_connections_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-054: conversations (TENANT_SCOPED)
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channelConnectionId: uuid('channel_connection_id')
      .notNull()
      .references(() => channelConnections.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    externalThreadId: varchar('external_thread_id', { length: 255 }).notNull(),
    status: conversationStatusEnum('status').notNull().default('OPEN'),
    priority: priorityLevelEnum('priority').notNull().default('NORMAL'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    assignedTeamId: uuid('assigned_team_id'),
    unreadCount: integer('unread_count').notNull().default(0),
    lastMessagePreview: varchar('last_message_preview', { length: 280 }),
    lastCustomerMessageAt: timestamp('last_customer_message_at', { withTimezone: true }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    firstResponseAt: timestamp('first_response_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_conversations_tenant_conn_thread').on(
      table.tenantId,
      table.channelConnectionId,
      table.externalThreadId,
    ),
    index('idx_conversations_tenant_status_last_msg').on(
      table.tenantId,
      table.status,
      table.lastMessageAt.desc(),
    ),
    index('idx_conversations_tenant_assignee_status').on(
      table.tenantId,
      table.assignedUserId,
      table.status,
    ),
    index('idx_conversations_tenant_created').on(table.tenantId, table.createdAt.desc()),
    index('idx_conversations_tenant_last_msg_id').on(
      table.tenantId,
      table.lastMessageAt.desc(),
      table.id.desc(),
    ),
    index('idx_conversations_tenant_updated').on(table.tenantId, table.updatedAt.desc()),
    pgPolicy('rls_conversations_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-055: conversation_assignments (TENANT_SCOPED)
export const conversationAssignments = pgTable(
  'conversation_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    assignedByUserId: uuid('assigned_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: varchar('reason', { length: 160 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_conversation_assignments_convo_created').on(
      table.conversationId,
      table.createdAt.desc(),
    ),
    pgPolicy('rls_conversation_assignments_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-056: conversation_tags (TENANT_SCOPED)
export const conversationTags = pgTable(
  'conversation_tags',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    tag: varchar('tag', { length: 64 }).notNull(),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_conversation_tags_convo_tag').on(table.conversationId, table.tag),
    index('idx_conversation_tags_tenant_tag').on(table.tenantId, table.tag),
    pgPolicy('rls_conversation_tags_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-057: messages (TENANT_SCOPED)
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'restrict' }),
    externalMessageId: varchar('external_message_id', { length: 255 }),
    direction: messageDirectionEnum('direction').notNull(),
    senderType: messageSenderTypeEnum('sender_type').notNull(),
    messageType: messageTypeEnum('message_type').notNull().default('TEXT'),
    body: text('body'),
    replyToMessageId: uuid('reply_to_message_id').references((): AnyPgColumn => messages.id, {
      onDelete: 'set null',
    }),
    deliveryStatus: deliveryStatusEnum('delivery_status').notNull(),
    sentByUserId: uuid('sent_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    aiSuggestionId: uuid('ai_suggestion_id'),
    providerErrorCode: varchar('provider_error_code', { length: 80 }),
    providerErrorMessage: text('provider_error_message'),
    providerPayload: jsonb('provider_payload'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_messages_tenant_convo_ext_id')
      .on(table.tenantId, table.conversationId, table.externalMessageId)
      .where(sql`external_message_id IS NOT NULL`),
    index('idx_messages_tenant_convo_created').on(
      table.tenantId,
      table.conversationId,
      table.createdAt,
    ),
    index('idx_messages_tenant_convo_created_id').on(
      table.tenantId,
      table.conversationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    pgPolicy('rls_messages_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-058: message_attachments (TENANT_SCOPED)
export const messageAttachments = pgTable(
  'message_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 120 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageObjectKey: text('storage_object_key').notNull(),
    checksumSha256: varchar('checksum_sha256', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_message_attachments_message_id').on(table.messageId),
    pgPolicy('rls_message_attachments_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-059: internal_notes (TENANT_SCOPED, strictly hidden from client portal roles)
export const internalNotes = pgTable(
  'internal_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_internal_notes_tenant_convo_created').on(
      table.tenantId,
      table.conversationId,
      table.createdAt,
    ),
    pgPolicy('rls_internal_notes_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-060: saved_replies (TENANT_SCOPED)
export const savedReplies = pgTable(
  'saved_replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    shortcut: varchar('shortcut', { length: 40 }).notNull(),
    title: varchar('title', { length: 150 }).notNull(),
    bodyBn: text('body_bn'),
    bodyEn: text('body_en').notNull(),
    channelScope: channelTypeEnum('channel_scope'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_saved_replies_tenant_shortcut')
      .on(table.tenantId, table.shortcut)
      .where(sql`deleted_at IS NULL`),
    pgPolicy('rls_saved_replies_tenant_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
