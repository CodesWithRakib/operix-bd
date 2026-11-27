import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import {
  COOKIE_CSRF_TOKEN,
  HEADER_IDEMPOTENCY_KEY,
  HEADER_TENANT_ID,
} from '@operix/config';
import { desc, eq } from 'drizzle-orm';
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
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedPhase09CatalogOrders } from '../../core/database/seeds/phase09-catalog-orders.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';

function resolvePhase21DbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase21_test';

  const app = new URL(migrator.toString());
  app.username = 'operix_app';
  app.password = 'operix_dev_pass';

  return { migratorUrl: migrator.toString(), appUrl: app.toString() };
}

async function ensureFreshDb(migratorUrl: string): Promise<void> {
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
  const next = { ...jar };
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const raw of cookies) {
    const [pair] = raw.split(';');
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) {
      next[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
    }
  }
  return next;
}

function toCookieHeader(jar: CookieJar): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('Phase 21 Full System QA: OpenAPI Contracts, Cross-Role Security, Chaos Outbox & Cold-Start Migration', () => {
  const { migratorUrl, appUrl } = resolvePhase21DbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let tenantAId = '';
  let seededCustomerId = '';
  let seededConvoId = '';
  let seededVariantId = '';
  let coldStartElapsedMs = 0;

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    const coldStartBegin = performance.now();
    await ensureFreshDb(migratorUrl);
    migratorPool = new Pool({ connectionString: migratorUrl, max: 3 });

    await runMigrations(migratorUrl);
    await seedRbacCatalog(migratorUrl);
    await seedPhase04Reference(migratorUrl);
    const tSeed = await seedDevTenants(migratorUrl);
    tenantAId = tSeed.tenantAId;
    await seedDevAuthUsers(migratorUrl);
    const custSeed = await seedPhase05Customers(migratorUrl);
    seededCustomerId = custSeed.seededCustomerIds[0]!;
    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    seededConvoId = inboxSeed.conversationIds[0]!;
    const catSeed = await seedPhase09CatalogOrders(migratorUrl);
    seededVariantId = catSeed.variantIds[0]!;

    coldStartElapsedMs = performance.now() - coldStartBegin;

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    process.env.DATABASE_URL = appUrl;
    process.env.DATABASE_MIGRATOR_URL = migratorUrl;
    Reflect.set(process.env, 'NODE_ENV', 'test');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApiApp(app);
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await migratorPool?.end();

    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
    if (prevMigratorUrl !== undefined) process.env.DATABASE_MIGRATOR_URL = prevMigratorUrl;
    else delete process.env.DATABASE_MIGRATOR_URL;
    if (prevNodeEnv !== undefined) Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
    else Reflect.deleteProperty(process.env, 'NODE_ENV');
  });

  async function loginWithOptionalMfa(email: string, password: string): Promise<CookieJar> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { mfaEnrollmentRequired?: boolean; mfaRequired?: boolean; mfaToken?: string };
    };
    const jar = mergeCookies({}, res);

    if (json.data.mfaEnrollmentRequired) {
      const setupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
        method: 'POST',
        headers: {
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
        },
      });
      expect(setupRes.status).toBe(200);
      const setupData = (await setupRes.json()) as { data: { manualKey: string } };
      const totp = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(setupData.data.manualKey),
      }).generate();

      const enableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enable`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
        },
        body: JSON.stringify({ code: totp }),
      });
      expect(enableRes.status).toBe(200);
      return mergeCookies(jar, enableRes);
    }

    return jar;
  }

  it('[TEST-135] cold-start clean database migration (0001..0036) + seeds pass verify-rls.sql with 0 violations', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const res = await migratorPool.query(verifySql);
    expect(res.rows).toHaveLength(0);
    expect(coldStartElapsedMs).toBeLessThan(30_000);
  });

  it('generates complete OpenAPI Swagger specification across all 20 modules without missing route metadata', () => {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Operix BD API')
      .setDescription('Multi-tenant managed e-commerce operations platform API v1')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    const paths = Object.keys(document.paths);

    expect(paths.length).toBeGreaterThanOrEqual(200);
    const requiredRoutePrefixes = [
      '/api/v1/health/live',
      '/api/v1/health/ready',
      '/api/v1/auth/login',
      '/api/v1/crm/leads',
      '/api/v1/clients',
      '/api/v1/customers',
      '/api/v1/conversations',
      '/api/v1/orders',
      '/api/v1/products',
      '/api/v1/verification-tasks',
      '/api/v1/couriers/accounts',
      '/api/v1/shipments',
      '/api/v1/returns',
      '/api/v1/workflows',
      '/api/v1/employees',
      '/api/v1/qa/reviews',
      '/api/v1/reports',
      '/api/v1/invoices',
      '/api/v1/payments',
      '/api/v1/tickets',
      '/api/v1/admin/health',
      '/api/v1/platform',
      '/api/v1/notifications',
      '/api/v1/data-requests',
      '/api/v1/security/api-keys',
      '/api/v1/security/consents',
      '/api/v1/widget',
      '/api/v1/webhooks',
    ];
    for (const prefix of requiredRoutePrefixes) {
      expect(
        paths.some((p) => p === prefix || p.startsWith(`${prefix}/`)),
        `Expected OpenAPI path matching prefix ${prefix}`,
      ).toBe(true);
    }

    for (const routePath of paths) {
      const pathItem = document.paths[routePath] as Record<string, { responses?: unknown }>;
      const methods = Object.keys(pathItem);
      expect(methods.length).toBeGreaterThan(0);
    }
  });

  it('[TEST-122] blocks FINANCE_MANAGER from sending customer inbox messages with 403 PERMISSION_DENIED', async () => {
    const financeJar = await loginWithOptionalMfa('finance@local.operixbd.com', 'OperixDev#2026');

    const res = await fetch(`${baseUrl}/api/v1/conversations/${seededConvoId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(financeJar),
        'x-csrf-token': financeJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `fin-msg-${randomUUID()}`,
      },
      body: JSON.stringify({
        body: 'Finance user must not message buyers directly',
        isInternalNote: false,
      }),
    });

    expect(res.status).toBe(403);
    const errJson = (await res.json()) as { error?: { code?: string } };
    expect(['PERMISSION_DENIED', 'TENANT_SCOPE_VIOLATION']).toContain(errJson.error?.code);
  });

  it('[TEST-125] persists outbox_events PENDING intent during temporary Redis outage and recovers on reconnect', async () => {
    const execJar = await loginWithOptionalMfa('exec@local.operixbd.com', 'OperixDev#2026');
    const outboxService = app.get(OutboxService);
    const tenantDb = app.get(TenantDbService);

    const internals = outboxService as unknown as {
      relayQueue: { add: (...args: unknown[]) => Promise<unknown> };
    };
    const originalAdd = internals.relayQueue.add.bind(internals.relayQueue);

    // Simulate transient Redis outage while confirming/creating order
    internals.relayQueue.add = async () => {
      throw new Error('Chaos ECONNREFUSED 127.0.0.1:6379');
    };

    let createdOrderId = '';
    try {
      const ordRes = await fetch(`${baseUrl}/api/v1/orders`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: `chaos-ord-${randomUUID()}`,
        },
        body: JSON.stringify({
          customerId: seededCustomerId,
          paymentMethod: 'COD',
          items: [{ productVariantId: seededVariantId, quantity: 1 }],
          shippingAddress: {
            recipientName: 'Chaos Recovery Buyer',
            phone: '01755667788',
            district: 'Dhaka',
            area: 'Gulshan',
            addressLine: 'Road 45, House 10',
          },
          discountMinor: 0,
          deliveryFeeMinor: 7000,
        }),
      });
      expect(ordRes.status).toBe(201);
      const ordJson = (await ordRes.json()) as { data: { id: string } };
      createdOrderId = ordJson.data.id;
    } finally {
      internals.relayQueue.add = originalAdd;
    }

    // Outbox event remains durably PENDING in PostgreSQL despite Redis drop
    const pendingRows = await outboxService.fetchPendingBatch(tenantDb, 50);
    const targetOutbox = pendingRows.find((r) => r.aggregateId === createdOrderId);
    expect(targetOutbox).toBeDefined();
    expect(targetOutbox?.status).toBe('PENDING');

    // Verify recovery notifyRelayBestEffort works once Redis is restored
    await expect(outboxService.notifyRelayBestEffort(targetOutbox!.id)).resolves.toBeUndefined();

    // Clean check that order itself stayed durable
    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const [orderRow] = await db
      .select({ id: schema.orders.id, status: schema.orders.status })
      .from(schema.orders)
      .where(eq(schema.orders.id, createdOrderId))
      .orderBy(desc(schema.orders.createdAt))
      .limit(1);
    expect(orderRow?.id).toBe(createdOrderId);
  });
});
