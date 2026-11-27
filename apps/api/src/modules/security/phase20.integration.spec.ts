import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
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
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { BlindIndexService } from '../../core/crypto/blind-index.service.js';
import { runMigrations } from '../../core/database/migrate.js';
import * as schema from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';

function resolvePhase20TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase20_test';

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

describe('Phase 20 Security Hardening, Privacy Compliance & RLS Sweep (TEST-105..108, TEST-128..131)', () => {
  const { migratorUrl, appUrl } = resolvePhase20TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let tenantAId = '';
  let tenantBId = '';
  let ownerUserId = '';
  let clientUserId = '';
  let seededCustomerId = '';

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;
  const cachedJars = new Map<string, CookieJar>();

  beforeAll(async () => {
    await ensureCleanDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    const tenantsRes = await seedDevTenants(migratorUrl);
    tenantAId = tenantsRes.tenantAId;
    tenantBId = tenantsRes.tenantBId;
    const authRes = await seedDevAuthUsers(migratorUrl);
    ownerUserId = authRes.ownerUserId;
    clientUserId = authRes.clientOwnerUserId;

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    migratorPool = new Pool({ connectionString: migratorUrl, max: 4 });
    appPool = new Pool({ connectionString: appUrl, max: 3 });

    const setupDb = drizzle(migratorPool, { schema });
    await setupDb.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    await setupDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, ownerUserId));
    await setupDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, clientUserId));

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'string' ? addr : addr.port}`;

    // Seed a synthetic customer inside Tenant A for data export / deletion testing
    const aes = app.get(AesGcmService);
    const blind = app.get(BlindIndexService);
    const [cust] = await setupDb
      .insert(schema.customers)
      .values({
        tenantId: tenantAId,
        displayName: 'Karim Test Buyer',
        primaryPhoneEncrypted: aes.encrypt('+8801799887766'),
        phoneMasked: '017****7766',
        phoneSearchHash: blind.computeTenantScopedHash(tenantAId, '+8801799887766'),
        emailEncrypted: aes.encrypt('karim@example.com'),
        defaultDistrict: 'Dhaka',
        defaultArea: 'Mirpur',
        defaultAddressEncrypted: aes.encrypt('House 12, Mirpur 10'),
      })
      .returning({ id: schema.customers.id });
    seededCustomerId = cust!.id;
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
    init: RequestInit & { tenantId?: string; bearerToken?: string } = {},
  ) {
    const headers = new Headers(init.headers);
    if (init.bearerToken) {
      headers.set('authorization', `Bearer ${init.bearerToken}`);
    } else if (Object.keys(jar).length > 0) {
      headers.set('cookie', toCookieHeader(jar));
    }
    if (!init.bearerToken && init.method && init.method !== 'GET' && init.method !== 'HEAD') {
      if (jar[COOKIE_CSRF_TOKEN]) headers.set('x-csrf-token', jar[COOKIE_CSRF_TOKEN]);
    }
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    if (init.tenantId) headers.set(HEADER_TENANT_ID, init.tenantId);

    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const nextJar = mergeCookies(jar, res);
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { res, body, jar: nextJar };
  }

  async function loginCookie(email: string): Promise<CookieJar> {
    const cached = cachedJars.get(email);
    if (cached) return cached;

    const r = await apiFetch({}, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
    });
    expect(r.res.status).toBe(200);
    let jar = r.jar;

    const d = r.body?.data as { mfaEnrollmentRequired?: boolean };
    if (d?.mfaEnrollmentRequired) {
      const sRes = await apiFetch(jar, '/api/v1/auth/mfa/setup', { method: 'POST', body: '{}' });
      const manualKey = (sRes.body?.data as { manualKey: string }).manualKey;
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
    }

    cachedJars.set(email, jar);
    return jar;
  }

  it('[TEST-105 / RLS Sweep] verifies 100% of TENANT_SCOPED tables enforce FORCE ROW LEVEL SECURITY and append-only grants', async () => {
    const rlsSql = readFileSync(
      resolve(process.cwd(), '..', '..', 'scripts', 'security', 'verify-rls.sql'),
      'utf8',
    );
    const result = await migratorPool.query(rlsSql);
    expect(result.rows).toEqual([]);

    await expect(appPool.query(`DELETE FROM data_requests`)).rejects.toMatchObject({ code: '42501' });
    await expect(appPool.query(`DELETE FROM api_keys`)).rejects.toMatchObject({ code: '42501' });
    await expect(appPool.query(`DELETE FROM consent_records`)).rejects.toMatchObject({ code: '42501' });
    await expect(appPool.query(`UPDATE audit_logs SET action = 'hacked'`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('[TEST-128 / API-151] issues scoped API key once, enforces permission & cross-tenant rejection (403), and revokes cleanly', async () => {
    const ownerJar = await loginCookie('owner@local.operixbd.com');

    const createKey = await apiFetch(ownerJar, '/api/v1/security/api-keys', {
      method: 'POST',
      tenantId: tenantAId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-key-${randomUUID()}` },
      body: JSON.stringify({
        tenantId: tenantAId,
        name: 'Dhaka ERP Read Key',
        permissions: ['orders.read', 'inbox.conversations.read'],
      }),
    });
    expect(createKey.res.status).toBe(201);
    const createdData = createKey.body?.data as {
      id: string;
      keyPrefix: string;
      plaintextKey: string;
    };
    expect(createdData.plaintextKey.startsWith('opx_live_')).toBe(true);
    expect(createdData.keyPrefix).toBe(createdData.plaintextKey.slice(0, 16));

    // Listing keys never returns plaintextKey or keyHash
    const listKeys = await apiFetch(ownerJar, '/api/v1/security/api-keys', {
      tenantId: tenantAId,
    });
    expect(listKeys.res.status).toBe(200);
    expect(JSON.stringify(listKeys.body)).not.toContain(createdData.plaintextKey);
    expect(JSON.stringify(listKeys.body)).not.toContain('keyHash');

    // Authorized read on Tenant A succeeds
    const okOrders = await apiFetch({}, '/api/v1/orders', {
      bearerToken: createdData.plaintextKey,
      tenantId: tenantAId,
    });
    expect(okOrders.res.status).toBe(200);

    // Cross-tenant attempt against Tenant B fails 403
    const crossTenant = await apiFetch({}, '/api/v1/orders', {
      bearerToken: createdData.plaintextKey,
      tenantId: tenantBId,
    });
    expect(crossTenant.res.status).toBe(403);

    // Missing permission fails 403
    const forbiddenCust = await apiFetch({}, '/api/v1/customers', {
      bearerToken: createdData.plaintextKey,
      tenantId: tenantAId,
    });
    expect(forbiddenCust.res.status).toBe(403);

    // Revoke key -> subsequent calls fail 401
    const revokeRes = await apiFetch(ownerJar, `/api/v1/security/api-keys/${createdData.id}`, {
      method: 'DELETE',
      tenantId: tenantAId,
    });
    expect(revokeRes.res.status).toBe(200);

    const revokedCall = await apiFetch({}, '/api/v1/orders', {
      bearerToken: createdData.plaintextKey,
      tenantId: tenantAId,
    });
    expect(revokedCall.res.status).toBe(401);
  });

  it('[TEST-106 / TEST-130 / API-143 & API-152] enforces maker-checker on data requests, records consent ledger, and protects tenant boundaries', async () => {
    const clientJar = await loginCookie('client@local.operixbd.com');
    const ownerJar = await loginCookie('owner@local.operixbd.com');

    // Consent ledger record (API-152)
    const consentRes = await apiFetch(ownerJar, '/api/v1/security/consents', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        subjectType: 'CUSTOMER',
        subjectId: seededCustomerId,
        consentType: 'SMS_OPT_IN',
        granted: true,
        evidenceRef: 'checkout-form-v1',
      }),
    });
    expect(consentRes.res.status).toBe(201);

    // Owner cannot create a data request for a customer outside Tenant B
    const wrongTenantCreate = await apiFetch(ownerJar, '/api/v1/data-requests', {
      method: 'POST',
      tenantId: tenantBId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-dr-wrong-${randomUUID()}` },
      body: JSON.stringify({
        requestType: 'DELETION',
        subjectCustomerId: seededCustomerId,
        reason: 'Cross-tenant boundary probe',
      }),
    });
    expect(wrongTenantCreate.res.status).toBe(404);

    // Client Owner creates deletion request for Tenant A customer
    const reqCreate = await apiFetch(clientJar, '/api/v1/data-requests', {
      method: 'POST',
      tenantId: tenantAId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-dr-${randomUUID()}` },
      body: JSON.stringify({
        requestType: 'DELETION',
        subjectCustomerId: seededCustomerId,
        reason: 'Buyer exercised PDPA right to erasure',
      }),
    });
    expect(reqCreate.res.status).toBe(201);
    const createdId = (reqCreate.body?.data as { id: string }).id;

    // Owner creates an EXPORT request and tries self-approval -> blocked with 403 Maker-Checker
    const ownerExportReq = await apiFetch(ownerJar, '/api/v1/data-requests', {
      method: 'POST',
      tenantId: tenantAId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-exp-${randomUUID()}` },
      body: JSON.stringify({
        requestType: 'EXPORT',
        subjectCustomerId: seededCustomerId,
        reason: 'Customer data portability export',
      }),
    });
    expect(ownerExportReq.res.status).toBe(201);
    const ownerReqId = (ownerExportReq.body?.data as { id: string }).id;

    const selfApprove = await apiFetch(ownerJar, `/api/v1/data-requests/${ownerReqId}/approve`, {
      method: 'POST',
      tenantId: tenantAId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-self-app-${randomUUID()}` },
      body: JSON.stringify({
        decision: 'APPROVED',
        reason: 'Attempting self approval',
      }),
    });
    expect(selfApprove.res.status).toBe(403);

    // SQL CHECK constraint also rejects requested_by = approved_by at database level
    await expect(
      migratorPool.query(
        `UPDATE data_requests SET approved_by = requested_by, status = 'APPROVED' WHERE id = $1`,
        [ownerReqId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // Distinct approver (Platform Owner) approves Client Owner's deletion request -> enqueues outbox event
    const distinctApprove = await apiFetch(ownerJar, `/api/v1/data-requests/${createdId}/approve`, {
      method: 'POST',
      tenantId: tenantAId,
      headers: { [HEADER_IDEMPOTENCY_KEY]: `idem-app-${randomUUID()}` },
      body: JSON.stringify({
        decision: 'APPROVED',
        reason: 'Verified identity and approved erasure job',
      }),
    });
    expect(distinctApprove.res.status).toBe(200);
    expect((distinctApprove.body?.data as { status: string }).status).toBe('APPROVED');

    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const outboxRows = await db
      .select()
      .from(schema.outboxEvents)
      .where(
        and(
          eq(schema.outboxEvents.aggregateType, 'data_request'),
          eq(schema.outboxEvents.aggregateId, createdId),
        ),
      );
    expect(outboxRows.some((r) => r.eventName === 'privacy.anonymize' && r.queueName === 'data-export')).toBe(true);
  });
});
