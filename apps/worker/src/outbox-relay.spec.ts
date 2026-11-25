import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutboxRelayProcessor } from './outbox-relay.processor.js';

function resolveWorkerBaseUrl(): string {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5433/operix_bd_test';
  const url = new URL(base);
  url.pathname = '/operix_bd_worker_test';
  return url.toString();
}

async function ensureWorkerTestDatabase(targetUrl: string): Promise<void> {
  const adminUrl = new URL(targetUrl);
  const dbName = adminUrl.pathname.replace(/^\//, '');
  adminUrl.pathname = '/postgres';

  const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  try {
    const existing = await adminPool.query<{ exists: number }>(
      `SELECT 1 AS exists FROM pg_database WHERE datname = $1`,
      [dbName],
    );
    if (existing.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await adminPool.end();
  }
}

describe('Phase 02 Worker Outbox Relay Processor', () => {
  const dbUrl = resolveWorkerBaseUrl();
  let pool: Pool;
  let processor: OutboxRelayProcessor;
  let prevDbUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureWorkerTestDatabase(dbUrl);
    pool = new Pool({ connectionString: dbUrl, max: 2 });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS "outbox_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "tenant_id" uuid,
        "aggregate_type" varchar(80) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "event_name" varchar(120) NOT NULL,
        "queue_name" varchar(80),
        "payload" jsonb NOT NULL,
        "status" varchar(20) DEFAULT 'PENDING' NOT NULL,
        "attempts" smallint DEFAULT 0 NOT NULL,
        "last_error" text,
        "published_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
    `);

    prevDbUrl = process.env.DATABASE_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;
    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', dbUrl);

    processor = new OutboxRelayProcessor();
  }, 20000);

  afterAll(async () => {
    await processor?.onModuleDestroy();
    await pool?.end();

    if (prevDbUrl === undefined) {
      Reflect.deleteProperty(process.env, 'DATABASE_URL');
    } else {
      Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);
    }
    if (prevNodeEnv === undefined) {
      Reflect.deleteProperty(process.env, 'NODE_ENV');
    } else {
      Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
    }
  });

  it('recovers PENDING outbox_events rows via fallback polling and transitions them to PUBLISHED idempotently', async () => {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_name, queue_name, payload, status)
       VALUES ('tenant', gen_random_uuid(), 'tenant.seeded', NULL, '{"source":"worker-test"}'::jsonb, 'PENDING')
       RETURNING id`,
    );
    const eventId = inserted.rows[0]?.id;
    expect(eventId).toBeTruthy();

    const processedCount = await processor.processPendingBatch(10);
    expect(processedCount).toBeGreaterThanOrEqual(1);

    const after = await pool.query<{
      status: string;
      attempts: number;
      published_at: Date | null;
    }>(`SELECT status, attempts, published_at FROM outbox_events WHERE id = $1`, [eventId]);

    expect(after.rows[0]?.status).toBe('PUBLISHED');
    expect(after.rows[0]?.attempts).toBe(1);
    expect(after.rows[0]?.published_at).not.toBeNull();

    // Idempotency: re-running for same already-PUBLISHED eventId returns false
    const secondRun = await processor.processEventById(eventId!);
    expect(secondRun).toBe(false);

    await pool.query(`DELETE FROM outbox_events WHERE id = $1`, [eventId]);
  });
});
