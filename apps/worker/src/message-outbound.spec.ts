import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MessageOutboundProcessor } from './message-outbound.processor.js';

function resolveWorkerBaseUrl(): string {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';
  const url = new URL(base);
  url.pathname = '/operix_bd_worker_test';
  return url.toString();
}

describe('Phase 06 Worker MessageOutboundProcessor (QUEUED -> SENDING -> SENT / FAILED / UNKNOWN)', () => {
  const dbUrl = resolveWorkerBaseUrl();
  let pool: Pool;
  let processor: MessageOutboundProcessor;
  let prevDbUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    const adminUrl = new URL(dbUrl);
    adminUrl.pathname = '/postgres';
    const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
    const exists = await adminPool.query(
      `SELECT 1 FROM pg_database WHERE datname = 'operix_bd_worker_test'`,
    );
    if (exists.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "operix_bd_worker_test"`);
    }
    await adminPool.end();

    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "messages" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid NOT NULL,
        "conversation_id" uuid NOT NULL,
        "external_message_id" varchar(255),
        "delivery_status" varchar(24) NOT NULL,
        "provider_error_code" varchar(80),
        "provider_error_message" text,
        "provider_payload" jsonb,
        "sent_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
    `);

    prevDbUrl = process.env.DATABASE_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;
    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', dbUrl);

    processor = new MessageOutboundProcessor();
    await processor.onModuleInit();
  }, 20000);

  afterAll(async () => {
    await processor?.onModuleDestroy();
    await pool?.end();

    if (prevDbUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_URL');
    else Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);
    if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  it('transitions QUEUED outbound messages to SENT, FAILED, and UNKNOWN via loopback dispatch contract', async () => {
    const tenantId = randomUUID();
    const convoId = randomUUID();
    const msgSentId = randomUUID();
    const msgFailId = randomUUID();
    const msgTimeoutId = randomUUID();

    await pool.query(
      `INSERT INTO messages (id, tenant_id, conversation_id, delivery_status)
       VALUES ($1, $2, $3, 'QUEUED'), ($4, $2, $3, 'QUEUED'), ($5, $2, $3, 'QUEUED')`,
      [msgSentId, tenantId, convoId, msgFailId, msgTimeoutId],
    );

    await processor.processOutboundJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'message',
      aggregateId: msgSentId,
      payload: {
        messageId: msgSentId,
        tenantId,
        conversationId: convoId,
        channelConnectionId: randomUUID(),
        channel: 'MESSENGER',
        externalAccountId: 'fb_page_1',
        externalThreadId: 'psid_1',
        messageType: 'TEXT',
        body: 'Dhaka delivery within 24 hours.',
      },
    });

    await processor.processOutboundJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'message',
      aggregateId: msgFailId,
      payload: {
        messageId: msgFailId,
        tenantId,
        conversationId: convoId,
        channelConnectionId: randomUUID(),
        channel: 'MESSENGER',
        externalAccountId: 'fb_page_1',
        externalThreadId: 'psid_1',
        messageType: 'TEXT',
        body: 'Trigger [SIMULATE_FAIL] case',
      },
    });

    await processor.processOutboundJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'message',
      aggregateId: msgTimeoutId,
      payload: {
        messageId: msgTimeoutId,
        tenantId,
        conversationId: convoId,
        channelConnectionId: randomUUID(),
        channel: 'WHATSAPP',
        externalAccountId: 'wa_1',
        externalThreadId: '+8801711000000',
        messageType: 'TEXT',
        body: 'Trigger [SIMULATE_TIMEOUT] case',
      },
    });

    const rows = await pool.query<{
      id: string;
      delivery_status: string;
      external_message_id: string | null;
      provider_error_code: string | null;
      sent_at: Date | null;
    }>(
      `SELECT id, delivery_status, external_message_id, provider_error_code, sent_at
       FROM messages WHERE id = ANY($1::uuid[])`,
      [[msgSentId, msgFailId, msgTimeoutId]],
    );

    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    expect(byId.get(msgSentId)?.delivery_status).toBe('SENT');
    expect(byId.get(msgSentId)?.external_message_id).toContain('mid.loopback.');
    expect(byId.get(msgSentId)?.sent_at).toBeTruthy();

    expect(byId.get(msgFailId)?.delivery_status).toBe('FAILED');
    expect(byId.get(msgFailId)?.provider_error_code).toBe('LOOPBACK_SIMULATED_ERROR');

    expect(byId.get(msgTimeoutId)?.delivery_status).toBe('UNKNOWN');
    expect(byId.get(msgTimeoutId)?.provider_error_code).toBe('PROVIDER_TIMEOUT');
  });
});
