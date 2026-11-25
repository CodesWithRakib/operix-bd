import { randomUUID } from 'node:crypto';
import { parseWorkerEnv } from '@operix/config';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MessageOutboundProcessor } from './message-outbound.processor.js';
import { WebhookIngestionProcessor } from './webhook-ingestion.processor.js';
import { encryptAesGcmEnvelope } from './worker-crypto.util.js';

function resolveWorkerMetaDbUrl(): string {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';
  const url = new URL(base);
  url.pathname = '/operix_bd_worker_meta_test';
  return url.toString();
}

describe('Phase 07 Worker Meta Graph v26.0 Outbound, OAuth 190 Expiry & WebhookIngestionProcessor', () => {
  const dbUrl = resolveWorkerMetaDbUrl();
  let pool: Pool;
  let outboundProcessor: MessageOutboundProcessor;
  let webhookProcessor: WebhookIngestionProcessor;
  let prevDbUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    const adminUrl = new URL(dbUrl);
    adminUrl.pathname = '/postgres';
    const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
    const exists = await adminPool.query(
      `SELECT 1 FROM pg_database WHERE datname = 'operix_bd_worker_meta_test'`,
    );
    if (exists.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "operix_bd_worker_meta_test"`);
    }
    await adminPool.end();

    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query(
      'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "channel_credentials" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "provider" varchar(40) NOT NULL,
        "encrypted_token_payload" text NOT NULL,
        "key_version" smallint DEFAULT 1 NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "channel_connections" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "channel" varchar(32) NOT NULL,
        "external_account_id" varchar(255) NOT NULL,
        "display_name" varchar(255) NOT NULL,
        "status" varchar(24) NOT NULL,
        "credential_id" uuid,
        "last_error" text,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "customers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "display_name" varchar(180) NOT NULL,
        "primary_phone_encrypted" text,
        "phone_masked" varchar(32),
        "phone_search_hash" varchar(128),
        "deleted_at" timestamp with time zone
      );
      CREATE TABLE IF NOT EXISTS "customer_identities" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "channel" varchar(32) NOT NULL,
        "external_user_id" varchar(255) NOT NULL,
        "display_name" varchar(180),
        "avatar_url" text,
        UNIQUE("tenant_id", "channel", "external_user_id")
      );
      CREATE TABLE IF NOT EXISTS "conversations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "channel_connection_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "external_thread_id" varchar(255) NOT NULL,
        "status" varchar(24) NOT NULL,
        "unread_count" integer DEFAULT 0 NOT NULL,
        "last_message_preview" text,
        "last_customer_message_at" timestamp with time zone,
        "last_message_at" timestamp with time zone,
        "resolved_at" timestamp with time zone,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "messages" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "conversation_id" uuid NOT NULL,
        "external_message_id" varchar(255),
        "direction" varchar(16) DEFAULT 'OUTBOUND' NOT NULL,
        "sender_type" varchar(16) DEFAULT 'AGENT' NOT NULL,
        "message_type" varchar(24) DEFAULT 'TEXT' NOT NULL,
        "body" text,
        "delivery_status" varchar(24) NOT NULL,
        "provider_error_code" varchar(80),
        "provider_error_message" text,
        "provider_payload" jsonb,
        "sent_at" timestamp with time zone,
        "delivered_at" timestamp with time zone,
        "read_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "webhook_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "status" varchar(24) NOT NULL,
        "error_message" text,
        "processed_at" timestamp with time zone
      );
      CREATE TABLE IF NOT EXISTS "outbox_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid,
        "aggregate_type" varchar(80) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "event_name" varchar(120) NOT NULL,
        "queue_name" varchar(80),
        "payload" jsonb NOT NULL,
        "status" varchar(20) NOT NULL,
        "published_at" timestamp with time zone
      );
    `);

    prevDbUrl = process.env.DATABASE_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;
    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', dbUrl);

    outboundProcessor = new MessageOutboundProcessor();
    webhookProcessor = new WebhookIngestionProcessor();
    await outboundProcessor.onModuleInit();
    await webhookProcessor.onModuleInit();
  }, 20000);

  afterAll(async () => {
    await outboundProcessor?.onModuleDestroy();
    await webhookProcessor?.onModuleDestroy();
    await pool?.end();

    if (prevDbUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_URL');
    else Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);
    if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  it('dispatches outbound Messenger payload to Graph v26.0, marks EXPIRED on error.code=190, and processes webhook status receipt', async () => {
    const workerEnv = parseWorkerEnv(process.env);
    const tenantId = randomUUID();
    const credId = randomUUID();
    const connId = randomUUID();
    const custId = randomUUID();
    const convoId = randomUUID();
    const msgOkId = randomUUID();
    const msg190Id = randomUUID();

    const encrypted = encryptAesGcmEnvelope(
      JSON.stringify({ accessToken: 'EAAB_live_test_token_v26', provider: 'META_MESSENGER' }),
      workerEnv.CREDENTIALS_MASTER_KEY_V1,
    );

    await pool.query(
      `INSERT INTO channel_credentials (id, tenant_id, provider, encrypted_token_payload) VALUES ($1, $2, 'META_MESSENGER', $3)`,
      [credId, tenantId, encrypted],
    );
    await pool.query(
      `INSERT INTO channel_connections (id, tenant_id, channel, external_account_id, display_name, status, credential_id)
       VALUES ($1, $2, 'MESSENGER', 'fb_page_live_77', 'Live Shop FB', 'ACTIVE', $3)`,
      [connId, tenantId, credId],
    );
    await pool.query(`INSERT INTO customers (id, tenant_id, display_name) VALUES ($1, $2, 'Buyer One')`, [
      custId,
      tenantId,
    ]);
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, channel_connection_id, customer_id, external_thread_id, status)
       VALUES ($1, $2, $3, $4, 'psid_buyer_77', 'OPEN')`,
      [convoId, tenantId, connId, custId],
    );
    await pool.query(
      `INSERT INTO messages (id, tenant_id, conversation_id, delivery_status) VALUES ($1, $2, $3, 'QUEUED'), ($4, $2, $3, 'QUEUED')`,
      [msgOkId, tenantId, convoId, msg190Id],
    );

    // 1. Successful Meta Graph v26.0 send
    const capturedRequests: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    const okFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedRequests.push({
        url: String(input),
        auth: headers.get('authorization'),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({ recipient_id: 'psid_buyer_77', message_id: 'm_meta_live_101' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const okProcessed = await outboundProcessor.processOutboundJob(
      {
        outboxEventId: randomUUID(),
        tenantId,
        aggregateType: 'message',
        aggregateId: msgOkId,
        payload: {
          messageId: msgOkId,
          tenantId,
          conversationId: convoId,
          channelConnectionId: connId,
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_live_77',
          externalThreadId: 'psid_buyer_77',
          messageType: 'TEXT',
          body: 'COD parcel confirmed.',
        },
      },
      { fetchImpl: okFetch },
    );
    expect(okProcessed).toBe(true);
    expect(capturedRequests[0]?.url).toBe('https://graph.facebook.com/v26.0/me/messages');
    expect(capturedRequests[0]?.auth).toBe('Bearer EAAB_live_test_token_v26');
    expect(capturedRequests[0]?.body).toEqual({
      recipient: { id: 'psid_buyer_77' },
      message: { text: 'COD parcel confirmed.' },
      messaging_type: 'RESPONSE',
    });

    const msgOkRow = await pool.query<{ delivery_status: string; external_message_id: string }>(
      `SELECT delivery_status, external_message_id FROM messages WHERE id = $1`,
      [msgOkId],
    );
    expect(msgOkRow.rows[0]?.delivery_status).toBe('SENT');
    expect(msgOkRow.rows[0]?.external_message_id).toBe('m_meta_live_101');

    // 2. Webhook ingestion updates SENT -> DELIVERED -> READ cleanly
    const weDeliveredId = randomUUID();
    const weReadId = randomUUID();
    await pool.query(
      `INSERT INTO webhook_events (id, status) VALUES ($1, 'QUEUED'), ($2, 'QUEUED')`,
      [weDeliveredId, weReadId],
    );

    await webhookProcessor.processWebhookJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'webhook_event',
      aggregateId: weDeliveredId,
      payload: {
        webhookEventId: weDeliveredId,
        tenantId,
        item: {
          kind: 'STATUS_RECEIPT',
          provider: 'META_MESSENGER',
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_live_77',
          externalEventId: 'fb_deliv:101',
          externalThreadId: 'psid_buyer_77',
          targetExternalMessageIds: ['m_meta_live_101'],
          watermarkMs: Date.now(),
          deliveryStatus: 'DELIVERED',
          providerErrorCode: null,
          providerErrorMessage: null,
          occurredAt: new Date().toISOString(),
        },
      },
    });

    const delivRow = await pool.query<{ delivery_status: string; delivered_at: Date | null }>(
      `SELECT delivery_status, delivered_at FROM messages WHERE id = $1`,
      [msgOkId],
    );
    expect(delivRow.rows[0]?.delivery_status).toBe('DELIVERED');
    expect(delivRow.rows[0]?.delivered_at).not.toBeNull();

    await webhookProcessor.processWebhookJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'webhook_event',
      aggregateId: weReadId,
      payload: {
        webhookEventId: weReadId,
        tenantId,
        item: {
          kind: 'STATUS_RECEIPT',
          provider: 'META_MESSENGER',
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_live_77',
          externalEventId: 'fb_read:101',
          externalThreadId: 'psid_buyer_77',
          targetExternalMessageIds: [],
          watermarkMs: Date.now() + 5000,
          deliveryStatus: 'READ',
          providerErrorCode: null,
          providerErrorMessage: null,
          occurredAt: new Date().toISOString(),
        },
      },
    });

    const readRow = await pool.query<{ delivery_status: string; read_at: Date | null }>(
      `SELECT delivery_status, read_at FROM messages WHERE id = $1`,
      [msgOkId],
    );
    expect(readRow.rows[0]?.delivery_status).toBe('READ');
    expect(readRow.rows[0]?.read_at).not.toBeNull();

    // 3. Mock Meta Graph OAuth Error 190 -> message FAILED + channel_connections.status = EXPIRED + outbox channel.token_expired
    const err190Fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            message: 'Error validating access token: Session has expired',
            type: 'OAuthException',
            code: 190,
          },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;

    const errProcessed = await outboundProcessor.processOutboundJob(
      {
        outboxEventId: randomUUID(),
        tenantId,
        aggregateType: 'message',
        aggregateId: msg190Id,
        payload: {
          messageId: msg190Id,
          tenantId,
          conversationId: convoId,
          channelConnectionId: connId,
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_live_77',
          externalThreadId: 'psid_buyer_77',
          messageType: 'TEXT',
          body: 'Should trigger 190 expiry.',
        },
      },
      { fetchImpl: err190Fetch },
    );
    expect(errProcessed).toBe(true);

    const msg190Row = await pool.query<{ delivery_status: string; provider_error_code: string }>(
      `SELECT delivery_status, provider_error_code FROM messages WHERE id = $1`,
      [msg190Id],
    );
    expect(msg190Row.rows[0]?.delivery_status).toBe('FAILED');
    expect(msg190Row.rows[0]?.provider_error_code).toBe('META_OAUTH_190');

    const connRow = await pool.query<{ status: string; last_error: string }>(
      `SELECT status, last_error FROM channel_connections WHERE id = $1`,
      [connId],
    );
    expect(connRow.rows[0]?.status).toBe('EXPIRED');
    expect(connRow.rows[0]?.last_error).toContain('Session has expired');

    const outboxRow = await pool.query<{ event_name: string }>(
      `SELECT event_name FROM outbox_events WHERE tenant_id = $1 AND aggregate_id = $2`,
      [tenantId, connId],
    );
    expect(outboxRow.rows.some((r) => r.event_name === 'channel.token_expired')).toBe(true);
  });
});
