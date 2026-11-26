import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import { and, desc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import * as schema from '../../core/database/schema/index.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase18PlatformOps } from '../../core/database/seeds/phase18-platform-ops.seed.js';

function resolvePhase18TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase18_test';

  const app = new URL(migrator.toString());
  app.username = 'operix_app';
  app.password = 'operix_dev_pass';

  return { migratorUrl: migrator.toString(), appUrl: app.toString() };
}

async function ensureCleanDatabase(migratorUrl: string): Promise<void> {
  const adminUrl = new URL(migratorUrl);
  const dbName = adminUrl.pathname.replace(/^\//, '');
  adminUrl.pathname = '/postgres';

  const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  try {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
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

describe('Phase 18 Internal & Super Admin Platform Operations Integration (TEST-116, TEST-117, TEST-118, TEST-120)', () => {
  const { migratorUrl, appUrl } = resolvePhase18TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let baseUrl = '';

  let tenantAId = '';
  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  const mfaSecrets = new Map<string, string>();
  const cachedJars = new Map<string, CookieJar>();

  beforeAll(async () => {
    await ensureCleanDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    const seededTenants = await seedDevTenants(migratorUrl);
    tenantAId = seededTenants.tenantAId;
    await seedPhase18PlatformOps(migratorUrl);

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    migratorPool = new Pool({ connectionString: migratorUrl, max: 5 });
    appPool = new Pool({ connectionString: appUrl, max: 3 });

    const resetDb = drizzle(migratorPool, { schema });
    await resetDb.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const uRows = await resetDb.select().from(schema.users);
    const ownerRow = uRows.find((u) => u.email === 'owner@local.operixbd.com');
    if (ownerRow) {
      await resetDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, ownerRow.id));
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);

    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'string' ? addr : addr.port}`;
  }, 120_000);

  afterAll(async () => {
    if (app) await app.close();
    if (appPool) await appPool.end();
    if (migratorPool) await migratorPool.end();
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
    if (prevMigratorUrl !== undefined) process.env.DATABASE_MIGRATOR_URL = prevMigratorUrl;
    else delete process.env.DATABASE_MIGRATOR_URL;
    if (prevNodeEnv !== undefined) Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
    else Reflect.deleteProperty(process.env, 'NODE_ENV');
  });

  async function apiFetch(
    jar: CookieJar,
    path: string,
    init: RequestInit & { tenantId?: string; idempotencyKey?: string } = {},
  ) {
    const headers = new Headers(init.headers);
    if (Object.keys(jar).length > 0) {
      headers.set('cookie', toCookieHeader(jar));
    }
    if (init.method && init.method !== 'GET' && init.method !== 'HEAD') {
      if (jar[COOKIE_CSRF_TOKEN]) headers.set('x-csrf-token', jar[COOKIE_CSRF_TOKEN]);
      if (init.body && !headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
    }
    if (init.tenantId) headers.set(HEADER_TENANT_ID, init.tenantId);
    if (init.idempotencyKey) {
      headers.set(HEADER_IDEMPOTENCY_KEY, init.idempotencyKey);
    } else if (init.method === 'POST') {
      headers.set(HEADER_IDEMPOTENCY_KEY, randomUUID());
    }

    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const nextJar = mergeCookies(jar, res);
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { res, body, jar: nextJar };
  }

  async function loginRaw(email: string) {
    const r = await apiFetch({}, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
    });
    expect(r.res.status).toBe(200);
    return r;
  }

  async function loginWithMfa(email: string): Promise<CookieJar> {
    const existing = cachedJars.get(email);
    if (existing) {
      return existing;
    }
    const r = await loginRaw(email);
    let jar = r.jar;
    const d = r.body?.data as { mfaEnrollmentRequired?: boolean; mfaRequired?: boolean };

    if (d?.mfaEnrollmentRequired) {
      const sRes = await apiFetch(jar, '/api/v1/auth/mfa/setup', { method: 'POST', body: '{}' });
      expect(sRes.res.status).toBe(200);
      const manualKey = (sRes.body?.data as { manualKey: string }).manualKey;
      mfaSecrets.set(email, manualKey);
      const totp = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(manualKey),
      });
      const eRes = await apiFetch(jar, '/api/v1/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totp.generate() }),
      });
      expect(eRes.res.status).toBe(200);
      jar = eRes.jar;
    } else if (d?.mfaRequired) {
      const manualKey = mfaSecrets.get(email);
      if (!manualKey) {
        throw new Error(`Missing cached MFA secret for ${email}`);
      }
      const totp = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(manualKey),
      });
      const vRes = await apiFetch(jar, '/api/v1/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: totp.generate() }),
      });
      expect(vRes.res.status).toBe(200);
      jar = vRes.jar;
    }
    cachedJars.set(email, jar);
    return jar;
  }

  it('[TEST-117] blocks unauthenticated, un-MFA platform staff, OPERATIONS_EXECUTIVE, and CLIENT_OWNER from /admin/*', async () => {
    // 1. Unauthenticated request rejected with 401
    const unauthRes = await apiFetch({}, '/api/v1/admin/health');
    expect(unauthRes.res.status).toBe(401);

    // 2. Un-MFA'd platform owner rejected with 403 MFA_REQUIRED
    const preMfaOwner = await loginRaw('owner@local.operixbd.com');
    const noMfaRes = await apiFetch(preMfaOwner.jar, '/api/v1/admin/health');
    expect(noMfaRes.res.status).toBe(403);
    expect((noMfaRes.body?.error as { code?: string })?.code).toBe('MFA_REQUIRED');

    // 3. OPERATIONS_EXECUTIVE and CLIENT_OWNER rejected with 403 PERMISSION_DENIED on every /admin/* route
    const execJar = await loginWithMfa('exec@local.operixbd.com');
    const clientJar = await loginWithMfa('client@local.operixbd.com');

    for (const jar of [execJar, clientJar]) {
      for (const path of [
        '/api/v1/admin/health',
        '/api/v1/admin/settings',
        '/api/v1/admin/integrations',
        '/api/v1/admin/webhooks',
        '/api/v1/admin/jobs/queues',
        '/api/v1/admin/jobs/failures',
        '/api/v1/admin/feature-flags',
        '/api/v1/admin/backups',
        '/api/v1/admin/security-events',
      ]) {
        const res = await apiFetch(jar, path);
        expect(res.res.status).toBe(403);
        expect((res.body?.error as { code?: string })?.code).toBe('PERMISSION_DENIED');
      }
    }
  });

  it('[TEST-116 / API-144] separates core readiness (/health/ready=200) from third-party provider degradation (/admin/health)', async () => {
    const ownerJar = await loginWithMfa('owner@local.operixbd.com');

    const patchRes = await apiFetch(ownerJar, '/api/v1/admin/integrations/PATHAO', {
      method: 'PATCH',
      body: JSON.stringify({
        healthStatus: 'DOWN',
        reason: 'Simulated Pathao timeout alert',
      }),
    });
    expect(patchRes.res.status).toBe(200);
    expect((patchRes.body?.data as { healthStatus: string }).healthStatus).toBe('DOWN');

    // Core PaaS readiness probe remains 200 ready despite PATHAO DOWN
    const readyRes = await apiFetch({}, '/api/v1/health/ready');
    expect(readyRes.res.status).toBe(200);
    expect((readyRes.body?.data as { status: string }).status).toBe('ready');

    // Admin health shows core app UP alongside degraded/down provider list
    const adminHealthRes = await apiFetch(ownerJar, '/api/v1/admin/health');
    expect(adminHealthRes.res.status).toBe(200);
    const data = adminHealthRes.body?.data as {
      app: { status: string; database: string; redis: string; r2: string };
      providers: Array<{ provider: string; healthStatus: string }>;
      dlqCount24h: number;
    };
    expect(data.app.status).toBe('UP');
    expect(data.app.database).toBe('UP');
    expect(data.app.redis).toBe('UP');
    const pathao = data.providers.find((p) => p.provider === 'PATHAO');
    expect(pathao?.healthStatus).toBe('DOWN');
    expect(data.providers.some((p) => p.provider === 'PLATFORM_SETTINGS')).toBe(false);
  });

  it('[TEST-118 / API-145] rejects forged-signature webhook replay (422) and replays verified FAILED webhooks idempotently', async () => {
    const ownerJar = await loginWithMfa('owner@local.operixbd.com');
    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);

    const badId = randomUUID();
    const validId = randomUUID();

    await db.insert(schema.webhookEvents).values([
      {
        id: badId,
        provider: 'STEADFAST',
        externalEventId: `forged-${badId}`,
        tenantId: tenantAId,
        signatureValid: false,
        payloadSanitized: { consignment_id: 'SF-FORGED', x_api_key: '[REDACTED]' },
        status: 'FAILED',
        errorMessage: 'Invalid HMAC signature',
      },
      {
        id: validId,
        provider: 'STEADFAST',
        externalEventId: `valid-${validId}`,
        tenantId: tenantAId,
        signatureValid: true,
        payloadSanitized: { consignment_id: 'SF-10029', status: 'delivered' },
        status: 'FAILED',
        errorMessage: 'Transient worker timeout',
      },
    ]);

    const listRes = await apiFetch(ownerJar, '/api/v1/admin/webhooks?status=FAILED&limit=20');
    expect(listRes.res.status).toBe(200);
    const listed = listRes.body?.data as Array<{ id: string }>;
    expect(listed.some((w) => w.id === badId)).toBe(true);
    expect(listed.some((w) => w.id === validId)).toBe(true);

    // Reject signatureValid = false
    const badReplay = await apiFetch(ownerJar, `/api/v1/admin/webhooks/${badId}/replay`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Testing forged replay rejection' }),
    });
    expect(badReplay.res.status).toBe(422);
    expect((badReplay.body?.error as { code?: string })?.code).toBe('VALIDATION_ERROR');

    // Reject short reason (<10 chars)
    const shortReasonReplay = await apiFetch(
      ownerJar,
      `/api/v1/admin/webhooks/${validId}/replay`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'too short' }),
      },
    );
    expect(shortReasonReplay.res.status).toBe(422);

    // Valid replay succeeds -> QUEUED + outbox_events + audit_logs
    const validReplay = await apiFetch(ownerJar, `/api/v1/admin/webhooks/${validId}/replay`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Deploy Steadfast parser hotfix #412' }),
    });
    expect(validReplay.res.status).toBe(201);
    expect((validReplay.body?.data as { status: string }).status).toBe('QUEUED');

    const [outboxRow] = await db
      .select()
      .from(schema.outboxEvents)
      .where(
        and(
          eq(schema.outboxEvents.aggregateType, 'webhook_event'),
          eq(schema.outboxEvents.aggregateId, validId),
        ),
      )
      .limit(1);
    expect(outboxRow).toBeTruthy();
    expect(outboxRow?.queueName).toBe('webhook-ingestion');
    expect((outboxRow?.payload as { isReplay?: boolean })?.isReplay).toBe(true);

    const [auditRow] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.action, 'platform.webhook_replayed'),
          eq(schema.auditLogs.entityId, validId),
        ),
      )
      .limit(1);
    expect(auditRow).toBeTruthy();

    // Mark PROCESSED and ensure duplicate replay returns 409 DUPLICATE_RESOURCE
    await db
      .update(schema.webhookEvents)
      .set({ status: 'PROCESSED', processedAt: new Date() })
      .where(eq(schema.webhookEvents.id, validId));

    const dupReplay = await apiFetch(ownerJar, `/api/v1/admin/webhooks/${validId}/replay`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Re-attempting already processed event' }),
    });
    expect(dupReplay.res.status).toBe(409);
  });

  it('[TEST-120 / API-146] inspects DLQ jobs, enforces >=10 char retry reason, reconciles PAID invoice without double-billing, and retries valid failures', async () => {
    const ownerJar = await loginWithMfa('owner@local.operixbd.com');
    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);

    // 1. Inspect seeded DLQ failure + queue depths
    const queuesRes = await apiFetch(ownerJar, '/api/v1/admin/jobs/queues');
    expect(queuesRes.res.status).toBe(200);
    expect(Array.isArray(queuesRes.body?.data)).toBe(true);

    const failuresRes = await apiFetch(ownerJar, '/api/v1/admin/jobs/failures?status=DEAD_LETTERED');
    expect(failuresRes.res.status).toBe(200);
    const failures = failuresRes.body?.data as Array<{ id: string; jobId: string }>;
    const seededDlq = failures.find((f) => f.jobId === 'seed-dlq-001');
    expect(seededDlq).toBeTruthy();

    // 2. Reject short reason
    const shortRes = await apiFetch(
      ownerJar,
      `/api/v1/admin/jobs/failures/${seededDlq!.id}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'retry' }),
      },
    );
    expect(shortRes.res.status).toBe(422);

    // 3. Valid retry -> RETRIED + outbox_events + audit log
    const retryRes = await apiFetch(
      ownerJar,
      `/api/v1/admin/jobs/failures/${seededDlq!.id}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'SMTP relay password rotated and tested' }),
      },
    );
    expect(retryRes.res.status).toBe(201);
    expect((retryRes.body?.data as { status: string }).status).toBe('RETRIED');

    const [retriedOutbox] = await db
      .select()
      .from(schema.outboxEvents)
      .where(
        and(
          eq(schema.outboxEvents.aggregateType, 'job_failure'),
          eq(schema.outboxEvents.aggregateId, seededDlq!.id),
        ),
      )
      .limit(1);
    expect(retriedOutbox).toBeTruthy();

    // 4. Reconciliation guard on subscription-billing where invoice is already PAID -> RESOLVED without outbox re-enqueue
    const paidInvoiceId = randomUUID();
    const billingDlqId = randomUUID();
    await db.insert(schema.invoices).values({
      id: paidInvoiceId,
      tenantId: tenantAId,
      invoiceNumber: `INV-P18-${paidInvoiceId.slice(0, 8)}`,
      status: 'PAID',
      currency: 'BDT',
      subtotalMinor: 499900,
      totalMinor: 499900,
      amountPaidMinor: 499900,
      dueAt: new Date(),
    });
    await db.insert(schema.jobFailures).values({
      id: billingDlqId,
      queueName: 'subscription-billing',
      jobId: `bill-${billingDlqId.slice(0, 8)}`,
      jobName: 'billing.charge-invoice',
      tenantId: tenantAId,
      payloadSanitized: { invoiceId: paidInvoiceId },
      errorMessage: 'Gateway read timeout after commit',
      attemptsMade: 3,
      status: 'DEAD_LETTERED',
    });

    const reconciledRes = await apiFetch(
      ownerJar,
      `/api/v1/admin/jobs/failures/${billingDlqId}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'Verify invoice payment state before retry' }),
      },
    );
    expect(reconciledRes.res.status).toBe(201);
    expect((reconciledRes.body?.data as { status: string }).status).toBe('RESOLVED');

    const [duplicateOutbox] = await db
      .select()
      .from(schema.outboxEvents)
      .where(
        and(
          eq(schema.outboxEvents.aggregateType, 'job_failure'),
          eq(schema.outboxEvents.aggregateId, billingDlqId),
        ),
      )
      .limit(1);
    expect(duplicateOutbox).toBeUndefined();

    const [reconcileAudit] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.action, 'platform.job_retried'),
          eq(schema.auditLogs.entityId, billingDlqId),
        ),
      )
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(1);
    expect((reconcileAudit?.afterData as { reconciledWithoutReenqueue?: boolean })?.reconciledWithoutReenqueue).toBe(true);
  });

  it('[API-147 / API-148 / API-150 / UI-085] manages feature flags, maintenance mode 503 enforcement, append-only backup drills, and security events', async () => {
    const ownerJar = await loginWithMfa('owner@local.operixbd.com');
    const clientJar = await loginWithMfa('client@local.operixbd.com');

    // 1. Toggle feature flag with tenant override
    const flagsList = await apiFetch(ownerJar, '/api/v1/admin/feature-flags');
    expect(flagsList.res.status).toBe(200);
    expect((flagsList.body?.data as Array<{ flagKey: string }>).length).toBeGreaterThanOrEqual(4);

    const patchFlag = await apiFetch(ownerJar, '/api/v1/admin/feature-flags/ai_global_enabled', {
      method: 'PATCH',
      body: JSON.stringify({
        defaultEnabled: true,
        tenantOverrides: { [tenantAId]: false },
        reason: 'Disable AI suggestions for Tenant A pilot evaluation',
      }),
    });
    expect(patchFlag.res.status).toBe(200);
    expect((patchFlag.body?.data as { tenantOverrides: Record<string, boolean> }).tenantOverrides[tenantAId]).toBe(false);

    // 2. Enable maintenance mode -> non-admin mutations blocked 503, GET & /admin/* allowed
    const enableMaint = await apiFetch(ownerJar, '/api/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        maintenanceMode: true,
        maintenanceMessage: 'Deploying PostgreSQL maintenance window (10 mins).',
        defaultRetentionDays: 730,
        reason: 'Planned Phase 18 maintenance window',
      }),
    });
    expect(enableMaint.res.status).toBe(200);

    const statusRes = await apiFetch({}, '/api/v1/platform/status');
    expect(statusRes.res.status).toBe(200);
    expect((statusRes.body?.data as { maintenanceMode: boolean }).maintenanceMode).toBe(true);

    const blockedOrderMutation = await apiFetch(clientJar, '/api/v1/orders', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({}),
    });
    expect(blockedOrderMutation.res.status).toBe(503);
    expect((blockedOrderMutation.body?.error as { code?: string })?.code).toBe('MAINTENANCE_MODE');

    const allowedReadDuringMaint = await apiFetch(clientJar, '/api/v1/orders', {
      tenantId: tenantAId,
    });
    expect(allowedReadDuringMaint.res.status).toBe(200);

    // Disable maintenance mode immediately
    const disableMaint = await apiFetch(ownerJar, '/api/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        maintenanceMode: false,
        maintenanceMessage: null,
        defaultRetentionDays: 730,
        reason: 'Maintenance window completed cleanly',
      }),
    });
    expect(disableMaint.res.status).toBe(200);

    // 3. Log restore drill & verify backup_records append-only SQL grant on operix_app
    const drillRes = await apiFetch(ownerJar, '/api/v1/admin/backups/drills', {
      method: 'POST',
      body: JSON.stringify({
        status: 'VERIFIED',
        rpoMinutes: 4,
        rtoMinutes: 31,
        notes: 'Staging PITR restore verification passed row-count checksums',
      }),
    });
    expect(drillRes.res.status).toBe(201);
    const drillId = (drillRes.body?.data as { id: string }).id;

    const backupsRes = await apiFetch(ownerJar, '/api/v1/admin/backups?backupType=RESTORE_DRILL');
    expect(backupsRes.res.status).toBe(200);
    expect((backupsRes.body?.data as Array<{ id: string }>).some((b) => b.id === drillId)).toBe(true);

    // operix_app cannot UPDATE/DELETE append-only backup_records
    await expect(
      appPool.query(`UPDATE backup_records SET notes = 'tampered' WHERE id = $1`, [drillId]),
    ).rejects.toMatchObject({ code: '42501' });

    // 4. Security events feed readable by platform admin
    const secRes = await apiFetch(ownerJar, '/api/v1/admin/security-events');
    expect(secRes.res.status).toBe(200);
    expect(Array.isArray(secRes.body?.data)).toBe(true);
  });
});
