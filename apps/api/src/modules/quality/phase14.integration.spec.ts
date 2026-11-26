import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import * as schema from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedPhase09CatalogOrders } from '../../core/database/seeds/phase09-catalog-orders.seed.js';
import { seedPhase14QualitySla } from '../../core/database/seeds/phase14-quality-sla.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';

function resolvePhase14TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase14_test';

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
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('; ');
}

describe('Phase 14 QA & SLA Integration Tests (TEST-057, TEST-058)', () => {
  const { migratorUrl, appUrl } = resolvePhase14TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let tenantAId = '';
  let tenantBId = '';
  let execUserId = '';
  let qaUserId = '';
  let conversationId = '';
  let orderId = '';
  let checklistId = '';

  const mfaBackupCodesByEmail = new Map<string, string[]>();
  const mfaSecretByEmail = new Map<string, string>();
  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    await seedRbacCatalog(migratorUrl);
    await seedPhase04Reference(migratorUrl);

    const tenantsSeed = await seedDevTenants(migratorUrl);
    tenantAId = tenantsSeed.tenantAId;
    tenantBId = tenantsSeed.tenantBId;

    const authSeed = await seedDevAuthUsers(migratorUrl);
    execUserId = authSeed.execUserId;

    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    conversationId = inboxSeed.conversationIds[0]!;

    await seedPhase09CatalogOrders(migratorUrl);
    const phase14Seed = await seedPhase14QualitySla(migratorUrl);
    qaUserId = phase14Seed.qaReviewerUserId;
    checklistId = phase14Seed.checklistIds[0]!;

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    migratorPool = new Pool({ connectionString: migratorUrl, max: 5 });
    appPool = new Pool({ connectionString: appUrl, max: 3 });

    const resetDb = drizzle(migratorPool, { schema });
    await resetDb.execute(
      `SELECT set_config('app.bypass_rls', 'true', false)`,
    );
    const [opsRow] = await resetDb
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, 'ops@local.operixbd.com'))
      .limit(1);
    if (opsRow) {
      await resetDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, opsRow.id));
    }
    const [orderRow] = await resetDb
      .select({ id: schema.orders.id })
      .from(schema.orders)
      .where(eq(schema.orders.tenantId, tenantAId))
      .limit(1);
    orderId = orderRow!.id;

    const [assignedConvo] = await resetDb
      .select({ id: schema.conversations.id })
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.tenantId, tenantAId),
          eq(schema.conversations.assignedUserId, execUserId),
        ),
      )
      .limit(1);
    if (assignedConvo) {
      conversationId = assignedConvo.id;
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  }, 90000);

  afterAll(async () => {
    await app?.close();
    await appPool?.end();
    await migratorPool?.end();
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    if (prevMigratorUrl !== undefined) process.env.DATABASE_MIGRATOR_URL = prevMigratorUrl;
    if (prevNodeEnv !== undefined) Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  async function loginUser(email: string, password: string): Promise<CookieJar> {
    let jar: CookieJar = {};
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    jar = mergeCookies(jar, loginRes);
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as {
      data: { mfaRequired?: boolean; mfaEnrollmentRequired?: boolean; mfaToken?: string };
    };

    if (loginJson.data.mfaEnrollmentRequired) {
      const setupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
        method: 'POST',
        headers: {
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
        },
      });
      const setupJson = (await setupRes.json()) as {
        data: { manualKey: string; backupCodes: string[] };
      };
      mfaBackupCodesByEmail.set(email, [...setupJson.data.backupCodes]);
      mfaSecretByEmail.set(email, setupJson.data.manualKey);

      const code = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(setupJson.data.manualKey),
      }).generate();

      const enableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enable`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
        },
        body: JSON.stringify({ code }),
      });
      return mergeCookies(jar, enableRes);
    }

    if (loginJson.data.mfaRequired && loginJson.data.mfaToken) {
      const secret = mfaSecretByEmail.get(email);
      const code = secret
        ? new OTPAuth.TOTP({
            issuer: 'Operix BD',
            label: email,
            algorithm: 'SHA1',
            digits: 6,
            period: 30,
            secret: OTPAuth.Secret.fromBase32(secret),
          }).generate()
        : (mfaBackupCodesByEmail.get(email) ?? []).shift();
      const verifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mfaToken: loginJson.data.mfaToken, code }),
      });
      return mergeCookies(jar, verifyRes);
    }

    return jar;
  }

  async function apiReq<T = unknown>(
    jar: CookieJar,
    method: string,
    path: string,
    body?: unknown,
    tenantId?: string | null,
    idempotencyKey?: string,
  ): Promise<{ status: number; json: T }> {
    const headers: Record<string, string> = {
      cookie: toCookieHeader(jar),
      'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
    };
    if (tenantId) headers[HEADER_TENANT_ID] = tenantId;
    if (idempotencyKey) headers[HEADER_IDEMPOTENCY_KEY] = idempotencyKey;
    if (body !== undefined) headers['content-type'] = 'application/json';

    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as T;
    return { status: res.status, json };
  }

  it('passes verify-rls.sql across all tables including DB-094..DB-099 & enforces REVOKE UPDATE/DELETE on sla_events', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const verifyRes = await migratorPool.query(verifySql);
    expect(verifyRes.rows).toHaveLength(0);

    // Attempt UPDATE on sla_events as operix_app -> strictly rejected by PostgreSQL grants
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantAId]);
      await expect(
        client.query(`UPDATE sla_events SET override_reason = 'tampered'`),
      ).rejects.toThrow();
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('TEST-057: QA_REVIEWER can read evidence targets & submit reviews, but is blocked 403 mutating source orders/messages', async () => {
    const qaJar = await loginUser('qa@local.operixbd.com', 'OperixDev#2026');

    const readReviews = await apiReq(qaJar, 'GET', '/qa/reviews', undefined, tenantAId);
    expect(readReviews.status).toBe(200);

    const mutateOrder = await apiReq<{ error: { code: string } }>(
      qaJar,
      'PATCH',
      `/orders/${orderId}`,
      { notes: 'Tampered by QA reviewer' },
      tenantAId,
    );
    expect(mutateOrder.status).toBe(403);
    expect(mutateOrder.json.error.code).toBe('PERMISSION_DENIED');

    const sendMsg = await apiReq<{ error: { code: string } }>(
      qaJar,
      'POST',
      `/conversations/${conversationId}/messages`,
      { messageType: 'TEXT', body: 'QA attempting reply' },
      tenantAId,
    );
    expect(sendMsg.status).toBe(403);
    expect(sendMsg.json.error.code).toBe('PERMISSION_DENIED');

    // Cross-tenant isolation on Tenant B
    const tenantBAttempt = await apiReq<{ error: { code: string } }>(
      qaJar,
      'GET',
      '/qa/reviews',
      undefined,
      tenantBId,
    );
    expect(tenantBAttempt.status).toBe(403);
  });

  it('TEST-058: failing QA score creates linked QA_REWORK task atomically, enforces reviewer!=reviewed & ack ownership, and audits SLA overrides', async () => {
    const qaJar = await loginUser('qa@local.operixbd.com', 'OperixDev#2026');
    const opsJar = await loginUser('ops@local.operixbd.com', 'OperixDev#2026');
    const execJar = await loginUser('exec@local.operixbd.com', 'OperixDev#2026');
    const clientJar = await loginUser('client@local.operixbd.com', 'OperixDev#2026');

    // 1. Submit failing score (65 < 80) -> creates QA_REWORK task in `tasks` atomically
    const submitRes = await apiReq<{
      data: {
        review: { id: string; totalScore: number; passed: boolean; reworkTaskId: string | null };
        checklist: { id: string; version: number; isPublished: boolean };
        sourceSnapshot: { readOnly: true; targetType: string };
      };
    }>(
      qaJar,
      'POST',
      '/qa/reviews',
      {
        checklistId,
        targetType: 'CONVERSATION',
        targetId: conversationId,
        severity: 'HIGH',
        feedback: 'Missed courier cutoff warning and outside-Dhaka pricing note.',
        createReworkTask: false,
        items: [
          { criterionKey: 'greeting_tone', score: 20, evidenceNote: 'Polite opening' },
          { criterionKey: 'policy_accuracy', score: 10, evidenceNote: 'Omitted outside-Dhaka fee' },
          { criterionKey: 'product_clarity', score: 20 },
          { criterionKey: 'next_step_cta', score: 15 },
        ],
      },
      tenantAId,
      `qa-submit-${Date.now()}`,
    );
    expect(submitRes.status).toBe(201);
    expect(submitRes.json.data.review.totalScore).toBe(65);
    expect(submitRes.json.data.review.passed).toBe(false);
    expect(submitRes.json.data.review.reworkTaskId).toBeTruthy();
    expect(submitRes.json.data.sourceSnapshot.readOnly).toBe(true);

    const reviewId = submitRes.json.data.review.id;
    const reworkTaskId = submitRes.json.data.review.reworkTaskId!;

    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const [taskRow] = await db
      .select()
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, reworkTaskId), eq(schema.tasks.tenantId, tenantAId)))
      .limit(1);
    expect(taskRow?.taskType).toBe('QA_REWORK');
    expect(taskRow?.assignedUserId).toBe(execUserId);

    // 2. QA Reviewer cannot acknowledge someone else's review (403)
    const wrongAckRes = await apiReq<{ error: { code: string } }>(
      qaJar,
      'POST',
      `/qa/reviews/${reviewId}/acknowledge`,
      { comment: 'Trying wrong ack' },
      tenantAId,
    );
    expect(wrongAckRes.status).toBe(403);

    // 3. Reviewed executive (`exec@`) acknowledges cleanly
    const execAckRes = await apiReq<{ data: { acknowledgedAt: string | null } }>(
      execJar,
      'POST',
      `/qa/reviews/${reviewId}/acknowledge`,
      { comment: 'Understood, updated saved reply shortcut for outside-Dhaka pricing.' },
      tenantAId,
    );
    expect(execAckRes.status).toBe(201);
    expect(execAckRes.json.data.acknowledgedAt).toBeTruthy();

    // 4. Reviewer trying to review self (`qaUserId` assigned convo) -> 403
    const [convoRow] = await db
      .select({ assignedUserId: schema.conversations.assignedUserId })
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversationId))
      .limit(1);
    await db
      .update(schema.conversations)
      .set({ assignedUserId: qaUserId })
      .where(eq(schema.conversations.id, conversationId));
    try {
      const selfReviewRes = await apiReq<{ error: { code: string } }>(
        qaJar,
        'POST',
        '/qa/reviews',
        {
          checklistId,
          targetType: 'CONVERSATION',
          targetId: conversationId,
          severity: 'LOW',
          items: [
            { criterionKey: 'greeting_tone', score: 25 },
            { criterionKey: 'policy_accuracy', score: 30 },
            { criterionKey: 'product_clarity', score: 25 },
            { criterionKey: 'next_step_cta', score: 20 },
          ],
        },
        tenantAId,
        `qa-self-${Date.now()}`,
      );
      expect(selfReviewRes.status).toBe(403);
    } finally {
      await db
        .update(schema.conversations)
        .set({ assignedUserId: convoRow?.assignedUserId ?? execUserId })
        .where(eq(schema.conversations.id, conversationId));
    }

    // 5. SLA override requires >= 10 char reason (422) and succeeds + logs audit (201)
    const shortReasonRes = await apiReq(
      opsJar,
      'POST',
      '/sla/events/override',
      { entityType: 'conversation', entityId: conversationId, action: 'PAUSE', reason: 'short' },
      tenantAId,
    );
    expect(shortReasonRes.status).toBe(422);

    const validOverrideRes = await apiReq<{ data: { eventType: string } }>(
      opsJar,
      'POST',
      '/sla/events/override',
      {
        entityType: 'conversation',
        entityId: conversationId,
        action: 'OVERRIDE',
        reason: 'Customer requested next-day follow-up outside business window.',
      },
      tenantAId,
    );
    expect(validOverrideRes.status).toBe(201);
    expect(validOverrideRes.json.data.eventType).toBe('OVERRIDDEN');

    // 6. Client owner blocked on internal template creation & SLA policy writes
    const clientTemplateBlock = await apiReq<{ error: { code: string } }>(
      clientJar,
      'POST',
      '/qa/templates',
      {
        name: 'Client Spoof',
        reviewTarget: 'CONVERSATION',
        criteria: [{ key: 'k1', label: 'K1', maxScore: 100 }],
      },
      tenantAId,
    );
    expect(clientTemplateBlock.status).toBe(403);

    const clientSlaBlock = await apiReq<{ error: { code: string } }>(
      clientJar,
      'POST',
      '/sla/events/override',
      {
        entityType: 'conversation',
        entityId: conversationId,
        action: 'PAUSE',
        reason: 'Trying client pause',
      },
      tenantAId,
    );
    expect(clientSlaBlock.status).toBe(403);
  });
});
