import { readFileSync } from 'node:fs';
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
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedPhase09CatalogOrders } from '../../core/database/seeds/phase09-catalog-orders.seed.js';
import { seedPhase11CourierReturns } from '../../core/database/seeds/phase11-courier-returns.seed.js';
import { seedPhase13WorkforceTasks } from '../../core/database/seeds/phase13-workforce-tasks.seed.js';
import { seedPhase14QualitySla } from '../../core/database/seeds/phase14-quality-sla.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { StorageService } from '../../core/storage/storage.service.js';

function resolvePhase15TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase15_test';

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

describe('Phase 15 Analytics, BI & Async Export Integration Tests (TEST-069, TEST-070)', () => {
  const { migratorUrl, appUrl } = resolvePhase15TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let storageService: StorageService;
  let baseUrl = '';
  let tenantAId = '';
  let tenantBId = '';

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

    await seedDevAuthUsers(migratorUrl);
    await seedPhase06Inbox(migratorUrl);
    await seedPhase09CatalogOrders(migratorUrl);
    await seedPhase11CourierReturns(migratorUrl);
    await seedPhase13WorkforceTasks(migratorUrl);
    await seedPhase14QualitySla(migratorUrl);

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

    for (const email of ['owner@local.operixbd.com', 'ops@local.operixbd.com']) {
      const [u] = await resetDb
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      if (u) {
        await resetDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, u.id));
      }
    }

    // Ensure at least one UNKNOWN shipment exists on Tenant A so dataCompleteness flags cleanly
    const [existingOrder] = await resetDb
      .select({ id: schema.orders.id, createdBy: schema.orders.createdBy })
      .from(schema.orders)
      .where(eq(schema.orders.tenantId, tenantAId))
      .limit(1);
    const [manualProv] = await resetDb
      .select({ id: schema.courierProviders.id })
      .from(schema.courierProviders)
      .limit(1);
    if (existingOrder && manualProv) {
      const existingShipments = await resetDb
        .select({ id: schema.shipments.id })
        .from(schema.shipments)
        .where(eq(schema.shipments.orderId, existingOrder.id));
      if (existingShipments.length === 0) {
        await resetDb.insert(schema.shipments).values({
          tenantId: tenantAId,
          orderId: existingOrder.id,
          courierProviderId: manualProv.id,
          shipmentDirection: 'OUTBOUND',
          idempotencyKey: `phase15-unknown-${existingOrder.id}`,
          status: 'UNKNOWN',
          codAmountMinor: 152000,
          createdBy: existingOrder.createdBy,
        });
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);
    storageService = app.get(StorageService);

    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'string' ? addr : addr.port}`;
  }, 60_000);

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
    if (init.idempotencyKey) headers.set(HEADER_IDEMPOTENCY_KEY, init.idempotencyKey);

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
        body: JSON.stringify({
          mfaToken: payload.mfaToken,
          code: totp.generate(),
        }),
      });
      expect(verify.res.status).toBe(200);
      jar = verify.jar;
    }

    return jar;
  }

  it('passes verify-rls.sql across all tables including DB-120 report_exports under operix_app', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(resolve(here, '../../../../../scripts/security/verify-rls.sql'), 'utf8');
    const res = await appPool.query(verifySql);
    expect(res.rows).toHaveLength(0);
  });

  it('TEST-069: blocks client roles from /reports/staff and /reports/finance (403) while returning tenant analytics and cross-tenant isolation', async () => {
    const clientJar = await loginUser('client@local.operixbd.com');
    const opsJar = await loginUser('ops@local.operixbd.com');
    const ownerJar = await loginUser('owner@local.operixbd.com');

    // Client can query operational & courier reports
    const opsReport = await apiFetch(clientJar, '/api/v1/reports/operations?groupBy=day', {
      tenantId: tenantAId,
    });
    expect(opsReport.res.status).toBe(200);
    const opsData = opsReport.body?.data as {
      timezone: string;
      currency: string;
      isPlatformInternal: boolean;
      dataCompleteness: { isComplete: boolean; warnings: string[] };
    };
    expect(opsData.timezone).toBe('Asia/Dhaka');
    expect(opsData.currency).toBe('BDT');
    expect(opsData.isPlatformInternal).toBe(false);
    expect(opsData.dataCompleteness.isComplete).toBe(false);
    expect(opsData.dataCompleteness.warnings.length).toBeGreaterThanOrEqual(1);

    // Client MUST be blocked from staff & internal finance profitability reports (403)
    const clientStaff = await apiFetch(clientJar, '/api/v1/reports/staff', {
      tenantId: tenantAId,
    });
    expect(clientStaff.res.status).toBe(403);

    const clientFinance = await apiFetch(clientJar, '/api/v1/reports/finance', {
      tenantId: tenantAId,
    });
    expect(clientFinance.res.status).toBe(403);

    const clientStaffExport = await apiFetch(clientJar, '/api/v1/reports/exports', {
      method: 'POST',
      tenantId: tenantAId,
      idempotencyKey: 'export-client-staff-blocked',
      body: JSON.stringify({
        reportKey: 'staff',
        format: 'CSV',
        filters: { dateFrom: '2026-11-01', dateTo: '2026-11-26', groupBy: 'day' },
      }),
    });
    expect(clientStaffExport.res.status).toBe(403);

    // Ops Manager CAN read staff report; Platform Owner CAN read finance P&L report
    const opsStaff = await apiFetch(opsJar, '/api/v1/reports/staff', {
      tenantId: tenantAId,
    });
    expect(opsStaff.res.status).toBe(200);
    const staffData = opsStaff.body?.data as { isPlatformInternal: boolean };
    expect(staffData.isPlatformInternal).toBe(true);

    const ownerFinance = await apiFetch(ownerJar, '/api/v1/reports/finance');
    expect(ownerFinance.res.status).toBe(200);
    const finData = ownerFinance.body?.data as {
      isPlatformInternal: boolean;
      kpis: Array<{ key: string }>;
    };
    expect(finData.isPlatformInternal).toBe(true);
    expect(finData.kpis.some((k) => k.key === 'operix_saas_mrr_minor')).toBe(true);

    // Export lifecycle: enqueue 202 -> cross-tenant isolated 404 -> READY signed download + expiry check
    const reqExportMissingIdem = await apiFetch(clientJar, '/api/v1/reports/exports', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        reportKey: 'orders',
        format: 'CSV',
        filters: { dateFrom: '2026-11-01', dateTo: '2026-11-26', groupBy: 'day' },
      }),
    });
    expect(reqExportMissingIdem.res.status).toBe(422);

    const createExport = await apiFetch(clientJar, '/api/v1/reports/exports', {
      method: 'POST',
      tenantId: tenantAId,
      idempotencyKey: 'export-tenant-a-orders-csv-01',
      body: JSON.stringify({
        reportKey: 'orders',
        format: 'CSV',
        filters: { dateFrom: '2026-11-01', dateTo: '2026-11-26', groupBy: 'day' },
      }),
    });
    expect(createExport.res.status).toBe(202);
    const exportDto = createExport.body?.data as { id: string; status: string };
    expect(exportDto.status).toBe('QUEUED');

    // Cross-tenant isolation: requesting Tenant A exportId under Tenant B returns 404
    const crossTenantFetch = await apiFetch(ownerJar, `/api/v1/reports/exports/${exportDto.id}`, {
      tenantId: tenantBId,
    });
    expect(crossTenantFetch.res.status).toBe(404);

    // Simulate READY object stored under Tenant A & confirm signed download URL works + delivers BOM CSV
    const csvBuffer = Buffer.from('\uFEFFOrder,Customer\nOPX-1,ফারহানা আক্তার\n', 'utf8');
    const objectKey = `tenants/${tenantAId}/exports/${exportDto.id}.csv`;
    await storageService.storeLocalObject({
      objectKey,
      mimeType: 'text/csv; charset=utf-8',
      buffer: csvBuffer,
    });

    const dbAdmin = drizzle(migratorPool, { schema });
    await dbAdmin.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    await dbAdmin
      .update(schema.reportExports)
      .set({
        status: 'READY',
        objectKey,
        rowCount: 1,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      })
      .where(eq(schema.reportExports.id, exportDto.id));

    const readyCheck = await apiFetch(clientJar, `/api/v1/reports/exports/${exportDto.id}`, {
      tenantId: tenantAId,
    });
    expect(readyCheck.res.status).toBe(200);
    const readyData = readyCheck.body?.data as { status: string; downloadUrl: string | null };
    expect(readyData.status).toBe('READY');
    expect(readyData.downloadUrl).toContain('local-download');

    const dlUrlObj = new URL(readyData.downloadUrl!);
    const dlRes = await fetch(`${baseUrl}${dlUrlObj.pathname}${dlUrlObj.search}`);
    expect(dlRes.status).toBe(200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(dlBuf.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(dlBuf.toString('utf8')).toContain('ফারহানা আক্তার');

    // Audit log records both reports.export_requested and reports.export_downloaded
    const dlAuditRows = await dbAdmin
      .select({ action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, exportDto.id));
    expect(dlAuditRows.map((a) => a.action)).toContain('reports.export_requested');
    expect(dlAuditRows.map((a) => a.action)).toContain('reports.export_downloaded');

    // Expired export returns 422
    await dbAdmin
      .update(schema.reportExports)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.reportExports.id, exportDto.id));

    const expiredFetch = await apiFetch(clientJar, `/api/v1/reports/exports/${exportDto.id}`, {
      tenantId: tenantAId,
    });
    expect(expiredFetch.res.status).toBe(422);
  });
});
