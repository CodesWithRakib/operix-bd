import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import * as schema from '../../core/database/schema/index.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase16Finance } from '../../core/database/seeds/phase16-finance.seed.js';
import { SslcommerzAdapter } from '../../integrations/payments/sslcommerz.adapter.js';
import { BillingCycleService } from './billing-cycle.service.js';

function resolvePhase16TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase16_test';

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

describe('Phase 16 Finance, Invoices, SSLCommerz S2S Validation & Billing Integration (TEST-075, TEST-076, TEST-078)', () => {
  const { migratorUrl, appUrl } = resolvePhase16TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let mockServer: Server;
  let mockGatewayBaseUrl = '';
  let mockValidationMode: 'VALID' | 'MISMATCH' | 'TRANSIENT_503' = 'VALID';
  let mockValidatorCalls = 0;

  let tenantAId = '';
  let tenantBId = '';
  let ownerUserId = '';
  let financeUserId = '';
  let dueInvoiceId = '';

  const mfaSecretByEmail = new Map<string, string>();
  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    const seedRes = await seedPhase16Finance(migratorUrl);
    dueInvoiceId = seedRes.dueInvoiceId;
    const seededTenants = await seedDevTenants(migratorUrl);
    tenantAId = seededTenants.tenantAId;
    tenantBId = seededTenants.tenantBId;

    mockServer = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/gwprocess/v4/api.php') {
        const bodyChunks: Buffer[] = [];
        req.on('data', (c: Buffer) => bodyChunks.push(c));
        req.on('end', () => {
          const parsed = new URLSearchParams(Buffer.concat(bodyChunks).toString('utf8'));
          const tranId = parsed.get('tran_id') ?? 'UNKNOWN';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'SUCCESS',
              sessionkey: `mock-sess-${tranId}`,
              GatewayPageURL: `${mockGatewayBaseUrl}/checkout/${encodeURIComponent(tranId)}`,
            }),
          );
        });
        return;
      }

      if (reqUrl.pathname === '/validator/api/validationserverAPI.php') {
        mockValidatorCalls += 1;
        if (mockValidationMode === 'TRANSIENT_503') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'UNAVAILABLE' }));
          return;
        }
        const valId = reqUrl.searchParams.get('val_id') ?? '';
        const tranIdMatch = valId.replace(/^MOCK-VAL-/, '');
        if (mockValidationMode === 'MISMATCH') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'VALID',
              tran_id: tranIdMatch,
              val_id: valId,
              currency_type: 'BDT',
              currency_amount: '1.00',
            }),
          );
          return;
        }

        // Echo expected exact amount encoded cleanly in val_id `MOCK-VAL-<major>-<tranId>` or default
        const parts = valId.split('__');
        const majorStr = parts[1] ?? '13750.00';
        const resolvedTranId = parts[2] ?? tranIdMatch;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'VALIDATED',
            tran_id: resolvedTranId,
            val_id: valId,
            currency_type: 'BDT',
            currency_amount: majorStr,
          }),
        );
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((resolveListen) => {
      mockServer.listen(0, '127.0.0.1', () => resolveListen());
    });
    const mockAddr = mockServer.address();
    mockGatewayBaseUrl = `http://127.0.0.1:${typeof mockAddr === 'string' || !mockAddr ? 0 : mockAddr.port}`;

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
    ownerUserId = uRows.find((u) => u.email === 'owner@local.operixbd.com')!.id;
    financeUserId = uRows.find((u) => u.email === 'finance@local.operixbd.com')!.id;

    for (const email of ['owner@local.operixbd.com', 'finance@local.operixbd.com']) {
      const uid = uRows.find((u) => u.email === email)?.id;
      if (uid) {
        await resetDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, uid));
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);

    const sslAdapter = app.get(SslcommerzAdapter);
    sslAdapter.configureOverrides({
      baseUrl: mockGatewayBaseUrl,
      storeId: 'operix_mock_store',
      storePasswd: 'operix_mock_pass',
      nodeEnv: 'test',
    });

    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'string' ? addr : addr.port}`;
  }, 60_000);

  afterAll(async () => {
    if (mockServer) mockServer.close();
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

  async function loginUser(email: string): Promise<CookieJar> {
    let jar: CookieJar = {};
    const r = await apiFetch(jar, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
    });
    expect(r.res.status).toBe(200);
    jar = r.jar;

    const payload = r.body?.data as {
      mfaEnrollmentRequired?: boolean;
      mfaRequired?: boolean;
      mfaToken?: string;
    };

    if (payload?.mfaEnrollmentRequired) {
      const setup = await apiFetch(jar, '/api/v1/auth/mfa/setup', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      expect(setup.res.status).toBe(200);
      const setupData = setup.body?.data as { manualKey: string };
      mfaSecretByEmail.set(email, setupData.manualKey);

      const totp = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(setupData.manualKey),
      });

      const en = await apiFetch(setup.jar, '/api/v1/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totp.generate() }),
      });
      expect(en.res.status).toBe(200);
      jar = en.jar;
    } else if (payload?.mfaRequired && payload.mfaToken) {
      const secret = mfaSecretByEmail.get(email)!;
      const totp = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secret),
      });
      const verify = await apiFetch(jar, '/api/v1/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaToken: payload.mfaToken, code: totp.generate() }),
      });
      expect(verify.res.status).toBe(200);
      jar = verify.jar;
    }

    return jar;
  }

  it('passes verify-rls.sql across all 109 tables & blocks operix_app UPDATE/DELETE on ledgers', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(resolve(here, '../../../../../scripts/security/verify-rls.sql'), 'utf8');
    const res = await appPool.query(verifySql);
    expect(res.rows).toHaveLength(0);

    // Client tenant transaction cannot read PLATFORM_INTERNAL expenses or salary_records
    const clientTx = await appPool.connect();
    try {
      await clientTx.query('BEGIN');
      await clientTx.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantAId]);
      const expRes = await clientTx.query(`SELECT COUNT(*)::int AS cnt FROM expenses`);
      const salRes = await clientTx.query(`SELECT COUNT(*)::int AS cnt FROM salary_records`);
      expect(Number(expRes.rows[0]?.cnt ?? 0)).toBe(0);
      expect(Number(salRes.rows[0]?.cnt ?? 0)).toBe(0);

      // operix_app cannot UPDATE financial_adjustments or DELETE invoices
      await clientTx.query('SAVEPOINT sp1');
      await expect(clientTx.query(`UPDATE financial_adjustments SET reason = 'hacked'`)).rejects.toThrow();
      await clientTx.query('ROLLBACK TO SAVEPOINT sp1');

      await clientTx.query('SAVEPOINT sp2');
      await expect(clientTx.query(`DELETE FROM invoices`)).rejects.toThrow();
      await clientTx.query('ROLLBACK TO SAVEPOINT sp2');

      await clientTx.query('COMMIT');
    } finally {
      clientTx.release();
    }
  });

  it('[TEST-073, TEST-075] enforces invoice immutability, adjustment math, S2S SSLCommerz IPN idempotency, and mismatch security alerts', async () => {
    const financeJar = await loginUser('finance@local.operixbd.com');
    const clientJar = await loginUser('client@local.operixbd.com');

    // Create DRAFT invoice
    const createDraft = await apiFetch(financeJar, '/api/v1/invoices', {
      method: 'POST',
      body: JSON.stringify({
        tenantId: tenantAId,
        items: [{ description: 'Test SaaS Growth', quantity: 1, unitPriceMinor: 1_475_000 }],
        discountMinor: 0,
        taxMinor: 0,
        dueAt: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
      }),
    });
    expect(createDraft.res.status).toBe(201);
    const createdInv = createDraft.body?.data as { id: string; status: string };
    expect(createdInv.status).toBe('DRAFT');

    // Patching DRAFT succeeds
    const patchDraft = await apiFetch(financeJar, `/api/v1/invoices/${createdInv.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ discountMinor: 0 }),
    });
    expect(patchDraft.res.status).toBe(200);

    // Issue invoice -> renders PDF & locks
    const issued = await apiFetch(financeJar, `/api/v1/invoices/${createdInv.id}/issue`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(issued.res.status).toBe(201);
    const issuedData = issued.body?.data as {
      status: string;
      pdfObjectKey: string;
      pdfDownloadUrl: string;
    };
    expect(issuedData.status).toBe('ISSUED');
    expect(issuedData.pdfObjectKey).toContain(`tenants/${tenantAId}/invoices/`);
    expect(issuedData.pdfDownloadUrl).toBeTruthy();

    // Download generated PDF via test server origin & verify %PDF- signature
    const parsedPdfUrl = new URL(issuedData.pdfDownloadUrl);
    const pdfRes = await fetch(`${baseUrl}${parsedPdfUrl.pathname}${parsedPdfUrl.search}`);
    expect(pdfRes.status).toBe(200);
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Attempt PATCH on ISSUED invoice -> 422 INVALID_STATE_TRANSITION
    const patchIssued = await apiFetch(financeJar, `/api/v1/invoices/${createdInv.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ discountMinor: 1000 }),
    });
    expect(patchIssued.res.status).toBe(422);

    // Maker-checker self-approval adjustment blocked 422
    const selfAdj = await apiFetch(financeJar, `/api/v1/invoices/${createdInv.id}/adjustments`, {
      method: 'POST',
      body: JSON.stringify({
        adjustmentType: 'CREDIT_NOTE',
        amountMinor: 100_000,
        reason: 'Trying self approval credit note',
        approvedByUserId: financeUserId,
      }),
    });
    expect(selfAdj.res.status).toBe(422);

    // Distinct approver (Platform Owner) adjustment succeeds (1,475,000 - 100,000 = 1,375,000 = BDT 13750.00)
    const validAdj = await apiFetch(financeJar, `/api/v1/invoices/${createdInv.id}/adjustments`, {
      method: 'POST',
      body: JSON.stringify({
        adjustmentType: 'CREDIT_NOTE',
        amountMinor: 100_000,
        reason: 'Agreed promotional SLA credit note',
        approvedByUserId: ownerUserId,
      }),
    });
    expect(validAdj.res.status).toBe(201);

    // Client initiates gateway payment against invoice (remaining 13750.00 BDT)
    const initPay = await apiFetch(clientJar, `/api/v1/invoices/${createdInv.id}/pay`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({ provider: 'SSLCOMMERZ' }),
    });
    expect(initPay.res.status).toBe(201);
    const payInitData = initPay.body?.data as {
      paymentId: string;
      providerReference: string;
      gatewayUrl: string;
    };
    expect(payInitData.gatewayUrl).toContain(`${mockGatewayBaseUrl}/checkout/`);

    // 1. Test transient 503 during IPN -> payment UNKNOWN + payment.reconcile queued (invoice stays ISSUED)
    mockValidationMode = 'TRANSIENT_503';
    const ipn503 = await fetch(`${baseUrl}/api/v1/payments/webhooks/sslcommerz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        tran_id: payInitData.providerReference,
        val_id: `MOCK-VAL__13750.00__${payInitData.providerReference}`,
      }).toString(),
    });
    expect(ipn503.status).toBe(200);
    const ipn503Json = (await ipn503.json()) as { data: { status: string } };
    expect(ipn503Json.data.status).toBe('UNKNOWN');

    // 2. Test forged amount mismatch -> 422 rejected + logged in security_events
    mockValidationMode = 'MISMATCH';
    const ipnMismatch = await fetch(`${baseUrl}/api/v1/payments/webhooks/sslcommerz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tran_id: payInitData.providerReference,
        val_id: `MOCK-VAL__1.00__${payInitData.providerReference}`,
      }),
    });
    expect(ipnMismatch.status).toBe(422);

    const secCheck = await migratorPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM security_events WHERE event_type = 'PAYMENT_VALIDATION_MISMATCH'`,
    );
    expect(Number(secCheck.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(1);

    // 3. Test valid S2S SSLCommerz IPN callback -> credits once + duplicate IPN is idempotent (no double-credit!)
    mockValidationMode = 'VALID';
    mockValidatorCalls = 0;
    const validIpnBody = new URLSearchParams({
      tran_id: payInitData.providerReference,
      val_id: `MOCK-VAL__13750.00__${payInitData.providerReference}`,
    }).toString();

    const ipn1 = await fetch(`${baseUrl}/api/v1/payments/webhooks/sslcommerz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: validIpnBody,
    });
    expect(ipn1.status).toBe(200);
    const ipn1Json = (await ipn1.json()) as { data: { idempotent: boolean; invoiceStatus: string } };
    expect(ipn1Json.data.idempotent).toBe(false);
    expect(ipn1Json.data.invoiceStatus).toBe('PAID');
    expect(mockValidatorCalls).toBe(1);

    // Replayed duplicate IPN
    const ipn2 = await fetch(`${baseUrl}/api/v1/payments/webhooks/sslcommerz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: validIpnBody,
    });
    expect(ipn2.status).toBe(200);
    const ipn2Json = (await ipn2.json()) as { data: { idempotent: boolean; invoiceStatus: string } };
    expect(ipn2Json.data.idempotent).toBe(true);
    expect(ipn2Json.data.invoiceStatus).toBe('PAID');
    expect(mockValidatorCalls).toBe(1); // Idempotent short-circuit before validator call

    const invAfter = await apiFetch(clientJar, `/api/v1/invoices/${createdInv.id}`, {
      tenantId: tenantAId,
    });
    const invDto = invAfter.body?.data as {
      status: string;
      amountPaidMinor: number;
      balanceDueMinor: number;
    };
    expect(invDto.status).toBe('PAID');
    expect(invDto.amountPaidMinor).toBe(1_375_000);
    expect(invDto.balanceDueMinor).toBe(0);
  });

  it('[TEST-076, TEST-078] blocks client access to expenses/payroll (403), enforces maker-checker, permits SUSPENDED self-cure payment, and runs renewal billing cycle', async () => {
    const financeJar = await loginUser('finance@local.operixbd.com');
    const ownerJar = await loginUser('owner@local.operixbd.com');
    const clientJar = await loginUser('client@local.operixbd.com');

    // Client attempting internal expenses, payroll, overview, profitability -> 403
    for (const path of [
      '/api/v1/expenses',
      '/api/v1/payroll',
      '/api/v1/finance/overview',
      '/api/v1/finance/profitability',
    ]) {
      const res = await apiFetch(clientJar, path, { tenantId: tenantAId });
      expect(res.res.status).toBe(403);
    }

    // Tenant isolation: Client on Tenant A cannot view Tenant B invoice or pass Tenant B header
    const crossTenant = await apiFetch(clientJar, `/api/v1/invoices/${dueInvoiceId}`, {
      tenantId: tenantBId,
    });
    expect(crossTenant.res.status).toBe(403);

    // Maker-checker on Expenses & Payroll
    const catsRes = await apiFetch(financeJar, '/api/v1/expenses/categories');
    const categories = (catsRes.body?.data ?? []) as Array<{ id: string }>;
    const catId = categories[0]!.id;

    const createExp = await apiFetch(financeJar, '/api/v1/expenses', {
      method: 'POST',
      body: JSON.stringify({
        categoryId: catId,
        allocatedTenantId: tenantAId,
        description: 'Client onboarding setup kit expense',
        amountMinor: 50_000,
        incurredOn: new Date().toISOString().slice(0, 10),
        submitImmediately: true,
      }),
    });
    expect(createExp.res.status).toBe(201);
    const expId = (createExp.body?.data as { id: string }).id;

    // Self-approve blocked
    const selfExpApprove = await apiFetch(financeJar, `/api/v1/expenses/${expId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    expect(selfExpApprove.res.status).toBe(422);

    // Distinct owner approves cleanly
    const ownerExpApprove = await apiFetch(ownerJar, `/api/v1/expenses/${expId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    expect(ownerExpApprove.res.status).toBe(201);

    // SUSPENDED subscription self-cure payment test:
    // Suspend Tenant A subscription + tenant
    await migratorPool.query(
      `UPDATE subscriptions SET status = 'SUSPENDED' WHERE tenant_id = $1`,
      [tenantAId],
    );
    await migratorPool.query(
      `UPDATE tenants SET status = 'SUSPENDED' WHERE id = $1`,
      [tenantAId],
    );

    try {
      // Blocked on normal operational endpoint while SUSPENDED
      const blockedOrder = await apiFetch(clientJar, '/api/v1/orders', {
        method: 'POST',
        tenantId: tenantAId,
        body: JSON.stringify({}),
      });
      expect(blockedOrder.res.status).toBe(403);

      // Permitted on POST /invoices/:id/pay (allowDuringSuspendedBilling: true)
      const selfCurePay = await apiFetch(clientJar, `/api/v1/invoices/${dueInvoiceId}/pay`, {
        method: 'POST',
        tenantId: tenantAId,
        body: JSON.stringify({ provider: 'SSLCOMMERZ' }),
      });
      expect(selfCurePay.res.status).toBe(201);
      const ref = (selfCurePay.body?.data as { providerReference: string }).providerReference;

      mockValidationMode = 'VALID';
      const cureIpn = await fetch(`${baseUrl}/api/v1/payments/webhooks/sslcommerz`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tran_id: ref,
          val_id: `MOCK-VAL__14750.00__${ref}`,
        }),
      });
      expect(cureIpn.status).toBe(200);

      // Subscription & tenant automatically reactivated back to ACTIVE!
      const subRes = await migratorPool.query<{ status: string }>(
        `SELECT status FROM subscriptions WHERE tenant_id = $1 LIMIT 1`,
        [tenantAId],
      );
      expect(subRes.rows[0]?.status).toBe('ACTIVE');
    } finally {
      await migratorPool.query(`UPDATE subscriptions SET status = 'ACTIVE' WHERE tenant_id = $1`, [tenantAId]);
      await migratorPool.query(`UPDATE tenants SET status = 'ACTIVE' WHERE id = $1`, [tenantAId]);
    }

    // Renewal billing cycle + Finance overview & Client Profitability (TEST-078)
    const cycleService = app.get(BillingCycleService);
    const futureNow = new Date(Date.now() + 40 * 86400 * 1000);
    const cycleOut = await cycleService.runBillingCycle({
      now: futureNow,
      actorUserId: financeUserId,
      onlyTenantId: tenantAId,
    });
    expect(cycleOut.generatedInvoices).toBeGreaterThanOrEqual(1);

    const overviewRes = await apiFetch(financeJar, '/api/v1/finance/overview');
    expect(overviewRes.res.status).toBe(200);
    const ov = overviewRes.body?.data as { mrrMinor: number; collectedThisMonthMinor: number };
    expect(ov.mrrMinor).toBeGreaterThan(0);
    expect(ov.collectedThisMonthMinor).toBeGreaterThanOrEqual(1_475_000);

    const profRes = await apiFetch(financeJar, '/api/v1/finance/profitability');
    expect(profRes.res.status).toBe(200);
    const profList = profRes.body?.data as Array<{ tenantId: string; saasMrrMinor: number }>;
    expect(profList.some((p) => p.tenantId === tenantAId && p.saasMrrMinor > 0)).toBe(true);
  });
});
