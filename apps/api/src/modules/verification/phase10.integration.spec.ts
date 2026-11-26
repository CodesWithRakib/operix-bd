import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COD_VERIFICATION_QUEUE, HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID, COOKIE_CSRF_TOKEN } from '@operix/config';
import { Queue } from 'bullmq';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedPhase09CatalogOrders } from '../../core/database/seeds/phase09-catalog-orders.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { attachRealtimeAdapter, type RedisIoAdapter } from '../../realtime/redis-io.adapter.js';
import { buildCallbackJobId } from './verification-lifecycle.service.js';

function resolvePhase10TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase10_test';

  const app = new URL(migrator.toString());
  app.username = 'operix_app';
  app.password = 'operix_dev_pass';

  return { migratorUrl: migrator.toString(), appUrl: app.toString() };
}

async function ensureDatabase(migratorUrl: string): Promise<void> {
  const adminUrl = new URL(migratorUrl);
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

type CookieJar = Record<string, string>;

function mergeCookies(jar: CookieJar, res: Response): CookieJar {
  const updated: CookieJar = { ...jar };
  const setCookies =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const [pair] = raw.split(';');
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const name = pair.slice(0, eqIdx).trim();
    const val = decodeURIComponent(pair.slice(eqIdx + 1).trim());
    if (val === '' || raw.toLowerCase().includes('max-age=0')) {
      delete updated[name];
    } else {
      updated[name] = val;
    }
  }
  return updated;
}

function toCookieHeader(jar: CookieJar): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('; ');
}

describe('Phase 10 COD Verification Integration Tests (TEST-027, 028, 030, RLS & Append-Only)', () => {
  const { migratorUrl, appUrl } = resolvePhase10TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let redisAdapter: RedisIoAdapter | null = null;
  let baseUrl = '';

  let tenantAId = '';
  let tenantBId = '';
  let customerAId = '';
  let variantId = '';
  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  async function loginUser(email: string) {
    let jar: CookieJar = {};
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
    });
    expect(res.status).toBe(200);
    jar = mergeCookies(jar, res);
    return jar;
  }

  async function createCodOrder(
    jar: CookieJar,
    tenantId: string,
    overrides: Record<string, unknown> = {},
  ) {
    const res = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [HEADER_TENANT_ID]: tenantId,
        [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
        cookie: toCookieHeader(jar),
        'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
      },
      body: JSON.stringify({
        customerId: customerAId,
        paymentMethod: 'COD',
        items: [{ productVariantId: variantId, quantity: 1 }],
        shippingAddress: {
          recipientName: 'Farhana Akter',
          phone: '01712345678',
          district: 'Dhaka',
          area: 'Banani',
          addressLine: 'House 24 Road 11 Banani Dhaka',
        },
        discountMinor: 0,
        deliveryFeeMinor: 7000,
        confirmDuplicate: true,
        ...overrides,
      }),
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { id: string; orderNumber: string; status: string } };
    return json.data;
  }

  beforeAll(async () => {
    await ensureDatabase(migratorUrl);
    migratorPool = new Pool({ connectionString: migratorUrl, max: 3 });
    await migratorPool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );

    await runMigrations(migratorUrl);
    await seedRbacCatalog(migratorUrl);
    const { plansByCode } = await seedPhase04Reference(migratorUrl);

    const tenantsSeed = await seedDevTenants(migratorUrl);
    tenantAId = tenantsSeed.tenantAId;
    tenantBId = tenantsSeed.tenantBId;

    await seedDevAuthUsers(migratorUrl);
    const customersSeed = await seedPhase05Customers(migratorUrl);
    customerAId = customersSeed.seededCustomerIds[0]!;
    await seedPhase06Inbox(migratorUrl);
    const catalogSeed = await seedPhase09CatalogOrders(migratorUrl);
    variantId = catalogSeed.variantIds[0]!;

    const growthPlanId = plansByCode['GROWTH'];
    if (growthPlanId) {
      const now = new Date();
      const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      for (const tid of [tenantAId, tenantBId]) {
        const subCheck = await migratorPool.query(
          'SELECT id FROM subscriptions WHERE tenant_id = $1 LIMIT 1',
          [tid],
        );
        if (subCheck.rows.length === 0) {
          await migratorPool.query(
            `INSERT INTO subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_start, current_period_end)
             VALUES ($1, $2, 'ACTIVE', 'MONTHLY', $3, $4)`,
            [tid, growthPlanId, now, end],
          );
        }
      }
    }

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    configureApiApp(app);
    redisAdapter = await attachRealtimeAdapter(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
  }, 45000);

  afterAll(async () => {
    await app?.close();
    if (redisAdapter) {
      await redisAdapter.closeRedis().catch(() => undefined);
    }
    await migratorPool?.end();
    if (prevDbUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_URL');
    else Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);
    if (prevMigratorUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_MIGRATOR_URL');
    else Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', prevMigratorUrl);
    if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  it('verifies RLS enforcement (verify-rls.sql = 0) and append-only REVOKE on verification_attempts', async () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
    const verifySql = readFileSync(resolve(repoRoot, 'scripts/security/verify-rls.sql'), 'utf8');
    const rlsRes = await migratorPool.query(verifySql);
    expect(rlsRes.rows).toHaveLength(0);

    const appPool = new Pool({ connectionString: appUrl, max: 2 });
    try {
      await expect(
        appPool.query(`UPDATE verification_attempts SET notes = 'tampered'`),
      ).rejects.toThrow(/permission denied/i);
      await expect(appPool.query(`DELETE FROM verification_attempts`)).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      await appPool.end();
    }
  });

  it('auto-creates verification task, validates CALLBACK_REQUESTED BullMQ delay, and CONFIRMED moves order to READY_TO_SHIP (TEST-027, 028, 030)', async () => {
    const execJar = await loginUser('exec@local.operixbd.com');
    const clientJar = await loginUser('client@local.operixbd.com');

    // 1. Create a COD order with short address to verify advisory flag generation & auto-task
    const order = await createCodOrder(execJar, tenantAId, {
      shippingAddress: {
        recipientName: 'Farhana Akter',
        phone: '01712345678',
        district: 'Dhaka',
        area: 'Banani',
        addressLine: 'Banani',
      },
    });
    expect(order.status).toBe('PENDING_VERIFICATION');

    const queueRes = await fetch(`${baseUrl}/api/v1/verification-tasks?status=PENDING`, {
      headers: {
        [HEADER_TENANT_ID]: tenantAId,
        cookie: toCookieHeader(execJar),
      },
    });
    expect(queueRes.status).toBe(200);
    const queueJson = (await queueRes.json()) as {
      data: Array<{
        id: string;
        orderId: string;
        phone: string | null;
        advisoryRiskFlags: Array<{ code: string }>;
        status: string;
      }>;
    };
    const task = queueJson.data.find((t) => t.orderId === order.id);
    expect(task).toBeDefined();
    expect(task!.phone).toBe('+8801712345678'); // Exec holds PERM-031 in ASSIGNED scope
    expect(task!.advisoryRiskFlags.some((f) => f.code === 'INCOMPLETE_ADDRESS')).toBe(true);

    // 2. Log NO_ANSWER attempt #1
    const noAnswerRes = await fetch(
      `${baseUrl}/api/v1/verification-tasks/${task!.id}/attempts`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        },
        body: JSON.stringify({
          outcome: 'NO_ANSWER',
          notes: 'Rang 6 times without pickup',
          durationSeconds: 25,
        }),
      },
    );
    expect(noAnswerRes.status).toBe(201);
    const noAnswerData = (await noAnswerRes.json()) as {
      data: { task: { attemptCount: number; status: string }; orderStatus: string };
    };
    expect(noAnswerData.data.task.attemptCount).toBe(1);
    expect(noAnswerData.data.task.status).toBe('PENDING');

    // 3. Past timestamp on CALLBACK_REQUESTED must fail cleanly with 422 (DomainException VALIDATION_ERROR)
    const badCbRes = await fetch(
      `${baseUrl}/api/v1/verification-tasks/${task!.id}/attempts`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        },
        body: JSON.stringify({
          outcome: 'CALLBACK_REQUESTED',
          callbackAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        }),
      },
    );
    expect(badCbRes.status).toBe(422);

    // 4. Future CALLBACK_REQUESTED inserts callback_schedules and enqueues delayed BullMQ job (TEST-028)
    const futureCallbackIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const cbRes = await fetch(`${baseUrl}/api/v1/verification-tasks/${task!.id}/attempts`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
      },
      body: JSON.stringify({
        outcome: 'CALLBACK_REQUESTED',
        callbackAt: futureCallbackIso,
        notes: 'Buyer requested call after lunch',
      }),
    });
    expect(cbRes.status).toBe(201);
    const cbData = (await cbRes.json()) as {
      data: {
        task: { status: string; attemptCount: number };
        callbackSchedule: { id: string; status: string } | null;
      };
    };
    expect(cbData.data.task.status).toBe('CALLBACK_SCHEDULED');
    expect(cbData.data.callbackSchedule?.status).toBe('PENDING');

    const scheduleId = cbData.data.callbackSchedule!.id;
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
    const checkQueue = new Queue(COD_VERIFICATION_QUEUE, {
      connection: { url: redisUrl, maxRetriesPerRequest: null, enableOfflineQueue: false },
    });
    try {
      const queuedJob = await checkQueue.getJob(buildCallbackJobId(scheduleId));
      expect(queuedJob).toBeDefined();
    } finally {
      await checkQueue.close().catch(() => undefined);
    }

    // 5. CONFIRMED atomically completes verification, moves order -> READY_TO_SHIP, updates usage_records & cancels pending callback
    const confirmRes = await fetch(
      `${baseUrl}/api/v1/verification-tasks/${task!.id}/attempts`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        },
        body: JSON.stringify({
          outcome: 'CONFIRMED',
          notes: 'Buyer confirmed Banani House 24 and ৳2,520 COD total',
          durationSeconds: 48,
        }),
      },
    );
    expect(confirmRes.status).toBe(201);
    const confirmJson = (await confirmRes.json()) as {
      data: {
        task: { status: string; attemptCount: number; attempts: Array<{ outcome: string }> };
        orderStatus: string;
      };
    };
    expect(confirmJson.data.task.status).toBe('CONFIRMED');
    expect(confirmJson.data.task.attemptCount).toBe(3);
    expect(confirmJson.data.orderStatus).toBe('READY_TO_SHIP');

    // Verify usage_records recorded 3 COD_CALLS attempts + Order Detail includes embedded verification summary
    const usageCheck = await migratorPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM usage_records WHERE tenant_id = $1 AND metric_key = 'COD_CALLS'`,
      [tenantAId],
    );
    expect(usageCheck.rows[0]?.cnt).toBe(3);

    const detailRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}`, {
      headers: {
        [HEADER_TENANT_ID]: tenantAId,
        cookie: toCookieHeader(clientJar),
      },
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      data: { status: string; verification: { status: string; attempts: Array<unknown> } | null };
    };
    expect(detailJson.data.status).toBe('READY_TO_SHIP');
    expect(detailJson.data.verification?.status).toBe('CONFIRMED');
    expect(detailJson.data.verification?.attempts).toHaveLength(3);

    // 6. External order cancellation closes verification task & cancels scheduled BullMQ callback jobs
    const cancelTarget = await createCodOrder(execJar, tenantAId);
    const list2 = await fetch(`${baseUrl}/api/v1/verification-tasks?status=PENDING`, {
      headers: { [HEADER_TENANT_ID]: tenantAId, cookie: toCookieHeader(execJar) },
    });
    const list2Json = (await list2.json()) as {
      data: Array<{ id: string; orderId: string }>;
    };
    const task2 = list2Json.data.find((t) => t.orderId === cancelTarget.id)!;

    const cb2Res = await fetch(`${baseUrl}/api/v1/verification-tasks/${task2.id}/callback`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [HEADER_TENANT_ID]: tenantAId,
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
      },
      body: JSON.stringify({
        scheduledFor: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        notes: 'Schedule before external cancel',
      }),
    });
    expect(cb2Res.status).toBe(201);
    const cb2Json = (await cb2Res.json()) as { data: { id: string } };

    const extCancelRes = await fetch(`${baseUrl}/api/v1/orders/${cancelTarget.id}/cancel-request`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: randomUUID(),
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
      },
      body: JSON.stringify({ reason: 'Customer cancelled via Inbox message' }),
    });
    expect(extCancelRes.status).toBe(201);

    const dbCheck = await migratorPool.query<{ status: string }>(
      `SELECT status FROM verification_tasks WHERE id = $1`,
      [task2.id],
    );
    expect(dbCheck.rows[0]?.status).toBe('CANCELLED');

    const cbDbCheck = await migratorPool.query<{ status: string }>(
      `SELECT status FROM callback_schedules WHERE id = $1`,
      [cb2Json.data.id],
    );
    expect(cbDbCheck.rows[0]?.status).toBe('CANCELLED');

    const checkQueue2 = new Queue(COD_VERIFICATION_QUEUE, {
      connection: { url: redisUrl, maxRetriesPerRequest: null, enableOfflineQueue: false },
    });
    try {
      const removedJob = await checkQueue2.getJob(buildCallbackJobId(cb2Json.data.id));
      expect(removedJob).toBeUndefined();
    } finally {
      await checkQueue2.close().catch(() => undefined);
    }
  }, 30000);
});
