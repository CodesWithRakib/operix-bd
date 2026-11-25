import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN } from '@operix/config';
import { and, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { BlindIndexService } from '../../core/crypto/blind-index.service.js';
import { runMigrations } from '../../core/database/migrate.js';
import { auditLogs, customerIdentities, customers } from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { CustomersService } from './customers.service.js';

function resolvePhase05TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase05_test';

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

describe('Phase 05 Customer CRM, Blind-Index Search, PII Masking & Atomic Merge Integration', () => {
  const { migratorUrl, appUrl } = resolvePhase05TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let blindIndex: BlindIndexService;
  let customersService: CustomersService;

  let tenantAId = '';
  let tenantBId = '';

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureDatabase(migratorUrl);
    migratorPool = new Pool({ connectionString: migratorUrl, max: 3 });
    await migratorPool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );

    await runMigrations(migratorUrl);
    await seedRbacCatalog(migratorUrl);
    await seedPhase04Reference(migratorUrl);

    const tenantsSeed = await seedDevTenants(migratorUrl);
    tenantAId = tenantsSeed.tenantAId;
    tenantBId = tenantsSeed.tenantBId;

    await seedDevAuthUsers(migratorUrl);
    await seedPhase05Customers(migratorUrl);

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
    await app.listen(0);
    baseUrl = await app.getUrl();

    tenantDb = app.get(TenantDbService);
    blindIndex = app.get(BlindIndexService);
    customersService = app.get(CustomersService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await migratorPool?.end();

    if (prevDbUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_URL');
    else Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);

    if (prevMigratorUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_MIGRATOR_URL');
    else Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', prevMigratorUrl);

    if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  async function loginCookie(email: string, password: string): Promise<CookieJar> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    return mergeCookies({}, res);
  }

  it('passes verify-rls.sql across all 40 tables & enforces blind-index hash and AES-GCM ciphertext storage', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const rlsRes = await migratorPool.query(verifySql);
    expect(rlsRes.rows).toHaveLength(0);

    // Identical phone hashes isolate strictly per tenantId
    const hashA = blindIndex.computeTenantScopedHash(tenantAId, '+8801712345678');
    const hashB = blindIndex.computeTenantScopedHash(tenantBId, '+8801712345678');
    expect(hashA).not.toBe(hashB);

    // Seeded customer PII columns in DB must be AES-GCM ciphertext (never plaintext)
    const rawRows = await tenantDb.withTenant(tenantAId, async (tx) => tx.select().from(customers));
    expect(rawRows.length).toBeGreaterThanOrEqual(3);
    for (const row of rawRows) {
      if (row.primaryPhoneEncrypted) {
        expect(row.primaryPhoneEncrypted.startsWith('v1:')).toBe(true);
        expect(row.primaryPhoneEncrypted).not.toContain('017');
      }
      if (row.emailEncrypted) {
        expect(row.emailEncrypted.startsWith('v1:')).toBe(true);
        expect(row.emailEncrypted).not.toContain('@example.com');
      }
      if (row.defaultAddressEncrypted) {
        expect(row.defaultAddressEncrypted.startsWith('v1:')).toBe(true);
        expect(row.defaultAddressEncrypted).not.toContain('Road');
      }
    }

    // Tenant B query under RLS never sees Tenant A customers
    const tenantBVisible = await tenantDb.withTenant(tenantBId, async (tx) =>
      tx.select().from(customers).where(eq(customers.tenantId, tenantAId)),
    );
    expect(tenantBVisible).toHaveLength(0);
  });

  it('[REQ-066, REQ-105] enforces role-based PII masking for CLIENT_MANAGER and audited revealPii for PERM-031 Operations Executive', async () => {
    const mgrJar = await loginCookie('client.mgr@local.operixbd.com', 'OperixDev#2026');
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // CLIENT_MANAGER (lacks PERM-031) searches by local BD phone -> finds profile with masked PII only
    const mgrSearchRes = await fetch(`${baseUrl}/api/v1/customers?phone=01715223344`, {
      headers: { cookie: toCookieHeader(mgrJar), 'x-tenant-id': tenantAId },
    });
    expect(mgrSearchRes.status).toBe(200);
    const mgrSearchJson = (await mgrSearchRes.json()) as {
      data: Array<{
        id: string;
        phoneMasked: string;
        emailMasked: string;
        canRevealPii: boolean;
        phone: string | null;
        email: string | null;
        addressLine: string | null;
      }>;
    };
    expect(mgrSearchJson.data).toHaveLength(1);
    const targetCustomer = mgrSearchJson.data[0]!;
    expect(targetCustomer.phoneMasked).toBe('+88017****3344');
    expect(targetCustomer.emailMasked).toBe('f***@example.com');
    expect(targetCustomer.canRevealPii).toBe(false);
    expect(targetCustomer.phone).toBeNull();
    expect(targetCustomer.email).toBeNull();
    expect(targetCustomer.addressLine).toBeNull();

    // CLIENT_MANAGER attempting ?revealPii=true is strictly denied (403 PERMISSION_DENIED)
    const mgrRevealRes = await fetch(
      `${baseUrl}/api/v1/customers/${targetCustomer.id}?revealPii=true`,
      {
        headers: { cookie: toCookieHeader(mgrJar), 'x-tenant-id': tenantAId },
      },
    );
    expect(mgrRevealRes.status).toBe(403);

    // OPERATIONS_EXECUTIVE (holds PERM-031 & assigned ONLY to tenantAId) can reveal PII & triggers customers.pii_viewed audit log
    const execRevealRes = await fetch(
      `${baseUrl}/api/v1/customers/${targetCustomer.id}?revealPii=true`,
      {
        headers: { cookie: toCookieHeader(execJar), 'x-tenant-id': tenantAId },
      },
    );
    expect(execRevealRes.status).toBe(200);
    const execRevealJson = (await execRevealRes.json()) as {
      data: {
        piiUnmasked: boolean;
        phone: string;
        email: string;
        addressLine: string;
      };
    };
    expect(execRevealJson.data.piiUnmasked).toBe(true);
    expect(execRevealJson.data.phone).toBe('+8801715223344');
    expect(execRevealJson.data.email).toBe('farhana.akter@example.com');
    expect(execRevealJson.data.addressLine).toContain('Banani');

    const auditRows = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.action, 'customers.pii_viewed'), eq(auditLogs.entityId, targetCustomer.id)),
        ),
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(1);

    // Cross-tenant lookup from unassigned Operations Executive to Tenant B fails 403 TENANT_SCOPE_VIOLATION
    const crossTenantRes = await fetch(`${baseUrl}/api/v1/customers`, {
      headers: { cookie: toCookieHeader(execJar), 'x-tenant-id': tenantBId },
    });
    expect(crossTenantRes.status).toBe(403);
  });

  it('[API-052, API-054, API-055] creates customer, detects duplicate blind-index phone 409, and atomically merges duplicate identities', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // Create customer in Tenant A + duplicate phone block (409)
    const createRes = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
        'idempotency-key': 'cust-create-001',
      },
      body: JSON.stringify({
        displayName: 'Nusrat Islam Buyer',
        phone: '01911-223344',
        email: 'nusrat.buyer@example.com',
        district: 'Dhaka',
        area: 'Mirpur',
        addressLine: 'Section 10, Block C, Mirpur, Dhaka',
        identity: {
          channel: 'MESSENGER',
          externalUserId: 'psid_nusrat_001',
          displayName: 'Nusrat FB',
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const targetCustomer = (
      (await createRes.json()) as { data: { id: string; totalOrdersCount: number } }
    ).data;

    const dupCreateRes = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
        'idempotency-key': 'cust-create-dup-001',
      },
      body: JSON.stringify({
        displayName: 'Nusrat Duplicate Phone',
        phone: '+8801911223344',
      }),
    });
    expect(dupCreateRes.status).toBe(409);

    // Create second channel-only duplicate profile (e.g., Instagram DM without phone initially)
    const secondaryRes = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
        'idempotency-key': 'cust-create-002',
      },
      body: JSON.stringify({
        displayName: 'Nusrat IG Account',
        notes: 'Asked about cash on delivery fee for Mirpur.',
        identity: {
          channel: 'INSTAGRAM',
          externalUserId: 'igsid_nusrat_99',
          displayName: '@nusrat_ig',
        },
      }),
    });
    expect(secondaryRes.status).toBe(201);
    const sourceCustomer = ((await secondaryRes.json()) as { data: { id: string } }).data;

    // Atomic merge source -> target + idempotency check
    const mergeRes = await fetch(`${baseUrl}/api/v1/customers/${targetCustomer.id}/merge`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
        'idempotency-key': 'cust-merge-001',
      },
      body: JSON.stringify({ sourceCustomerId: sourceCustomer.id }),
    });
    expect(mergeRes.status).toBe(201);
    const mergedJson = (await mergeRes.json()) as {
      data: {
        id: string;
        channels: string[];
        identities: Array<{ channel: string; externalUserId: string }>;
        notes: string;
      };
    };
    expect(mergedJson.data.id).toBe(targetCustomer.id);
    expect(mergedJson.data.channels).toContain('MESSENGER');
    expect(mergedJson.data.channels).toContain('INSTAGRAM');
    expect(mergedJson.data.identities).toHaveLength(2);
    expect(mergedJson.data.notes).toContain('Mirpur');

    // Replay with same Idempotency-Key succeeds cleanly
    const mergeReplay = await fetch(`${baseUrl}/api/v1/customers/${targetCustomer.id}/merge`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
        'idempotency-key': 'cust-merge-001',
      },
      body: JSON.stringify({ sourceCustomerId: sourceCustomer.id }),
    });
    expect(mergeReplay.status).toBe(201);

    // Merged source profile returns 404 on direct GET and holds mergedIntoCustomerId in DB
    const sourceAfterRes = await fetch(`${baseUrl}/api/v1/customers/${sourceCustomer.id}`, {
      headers: { cookie: toCookieHeader(execJar), 'x-tenant-id': tenantAId },
    });
    expect(sourceAfterRes.status).toBe(404);

    // Verify Phase 06 handoff helper findOrCreateByExternalIdentity resolves the merged target profile
    const resolved = await customersService.findOrCreateByExternalIdentity({
      tenantId: tenantAId,
      channel: 'INSTAGRAM',
      externalUserId: 'igsid_nusrat_99',
    });
    expect(resolved.created).toBe(false);
    expect(resolved.customer.id).toBe(targetCustomer.id);

    const movedIdentities = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx
        .select()
        .from(customerIdentities)
        .where(eq(customerIdentities.customerId, targetCustomer.id)),
    );
    expect(movedIdentities).toHaveLength(2);
  });
});
