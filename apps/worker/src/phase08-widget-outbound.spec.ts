import { randomUUID } from 'node:crypto';
import { WIDGET_NAMESPACE, WIDGET_REALTIME_EVENTS, widgetConversationRoom } from '@operix/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MessageOutboundProcessor } from './message-outbound.processor.js';

function resolveWorkerWidgetDbUrl(): string {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';
  const url = new URL(base);
  url.pathname = '/operix_bd_worker_widget_test';
  return url.toString();
}

describe('Phase 08 Worker WEBSITE_CHAT Live Delivery', () => {
  const dbUrl = resolveWorkerWidgetDbUrl();
  let pool: Pool;
  let processor: MessageOutboundProcessor;
  let prevDbUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    const adminUrl = new URL(dbUrl);
    adminUrl.pathname = '/postgres';
    const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
    const exists = await adminPool.query(
      `SELECT 1 FROM pg_database WHERE datname = 'operix_bd_worker_widget_test'`,
    );
    if (exists.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "operix_bd_worker_widget_test"`);
    }
    await adminPool.end();

    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await pool.query(`
      CREATE TABLE "messages" (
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

  it('transitions WEBSITE_CHAT QUEUED messages to SENT cleanly without requiring external Meta credentials', async () => {
    const tenantId = randomUUID();
    const convoId = randomUUID();
    const msgId = randomUUID();

    expect(WIDGET_NAMESPACE).toBe('/widget');
    expect(WIDGET_REALTIME_EVENTS.MESSAGE_RECEIVED).toBe('widget.message.received');
    expect(widgetConversationRoom(tenantId, convoId)).toBe(`widget:${tenantId}:${convoId}`);

    await pool.query(
      `INSERT INTO messages (id, tenant_id, conversation_id, delivery_status) VALUES ($1, $2, $3, 'QUEUED')`,
      [msgId, tenantId, convoId],
    );

    const processed = await processor.processOutboundJob({
      outboxEventId: randomUUID(),
      tenantId,
      aggregateType: 'message',
      aggregateId: msgId,
      payload: {
        messageId: msgId,
        tenantId,
        conversationId: convoId,
        channelConnectionId: randomUUID(),
        channel: 'WEBSITE_CHAT',
        externalAccountId: `widget_${tenantId}`,
        externalThreadId: `vis_${randomUUID()}`,
        messageType: 'TEXT',
        body: 'আপনার অর্ডার কনফার্ম হয়েছে।',
      },
    });

    expect(processed).toBe(true);
    const row = await pool.query<{ delivery_status: string; external_message_id: string }>(
      `SELECT delivery_status, external_message_id FROM messages WHERE id = $1`,
      [msgId],
    );
    expect(row.rows[0]?.delivery_status).toBe('SENT');
    expect(row.rows[0]?.external_message_id).toContain('webmid.loopback.');
  });
});
