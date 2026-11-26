import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import * as OTPAuth from 'otpauth';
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

function resolvePhase09TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase09_test';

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

describe('Phase 09 Catalog, Inventory & Order Engine Integration Tests (TEST-021, 022, 045, 046, 048)', () => {
  const { migratorUrl, appUrl } = resolvePhase09TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let redisAdapter: RedisIoAdapter | null = null;
  let baseUrl = '';

  let tenantAId = '';
  let tenantBId = '';
  let customerAId = '';
  let assignedConvoId = '';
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
    const { plansByCode } = await seedPhase04Reference(migratorUrl);

    const tenantsSeed = await seedDevTenants(migratorUrl);
    tenantAId = tenantsSeed.tenantAId;
    tenantBId = tenantsSeed.tenantBId;

    await seedDevAuthUsers(migratorUrl);
    const customersSeed = await seedPhase05Customers(migratorUrl);
    customerAId = customersSeed.seededCustomerIds[0]!;
    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    assignedConvoId = inboxSeed.conversationIds[0]!;
    await seedPhase09CatalogOrders(migratorUrl);

    // Ensure both tenants have active Growth subscriptions for ORDERS entitlement checks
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
  }, 90000);

  afterAll(async () => {
    await app?.close();
    await redisAdapter?.closeRedis();
    await migratorPool?.end();

    if (prevDbUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_URL');
    else Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);

    if (prevMigratorUrl === undefined) Reflect.deleteProperty(process.env, 'DATABASE_MIGRATOR_URL');
    else Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', prevMigratorUrl);

    if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
  });

  const mfaBackupCodesByEmail = new Map<string, string[]>();

  async function loginCookie(email: string, password: string): Promise<CookieJar> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { mfaRequired?: boolean; mfaEnrollmentRequired?: boolean; mfaToken?: string };
    };
    const jar = mergeCookies({}, res);

    if (body.data.mfaEnrollmentRequired) {
      const setupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
        method: 'POST',
        headers: {
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
        },
      });
      expect(setupRes.status).toBe(200);
      const setupJson = (await setupRes.json()) as {
        data: { manualKey: string; backupCodes: string[] };
      };
      mfaBackupCodesByEmail.set(email, [...setupJson.data.backupCodes]);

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
      expect(enableRes.status).toBe(200);
      return mergeCookies(jar, enableRes);
    }

    if (body.data.mfaRequired && body.data.mfaToken) {
      const codes = mfaBackupCodesByEmail.get(email) ?? [];
      const backupCode = codes.shift();
      expect(backupCode).toBeTruthy();

      const verifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mfaToken: body.data.mfaToken, code: backupCode }),
      });
      expect(verifyRes.status).toBe(200);
      return mergeCookies(jar, verifyRes);
    }

    return jar;
  }

  it('enforces verify-rls.sql with 0 violations across all 61 tables & REVOKEs UPDATE/DELETE on append-only ledgers', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const res = await migratorPool.query(verifySql);
    expect(res.rows).toHaveLength(0);

    const appPool = new Pool({ connectionString: appUrl, max: 1 });
    try {
      await expect(appPool.query(`UPDATE inventory_movements SET reason = 'hacked'`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(appPool.query(`DELETE FROM order_status_history`)).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await appPool.end();
    }
  });

  it('enforces tenant-scoped SKU uniqueness (TEST-045), costPriceMinor PERM-062 masking (TEST-046) & atomic CSV import error report', async () => {
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');
    const opsJar = await loginCookie('ops@local.operixbd.com', 'OperixDev#2026');
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    const createPayload = {
      name: 'Silk Kurti Collection',
      variants: [
        {
          sku: 'KURTI-01',
          variantName: 'Rose Gold M',
          sellingPriceMinor: 150000,
          costPriceMinor: 85000,
          stockQuantity: 10,
          lowStockThreshold: 3,
        },
      ],
    };

    const resA1 = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `prod-a1-${randomUUID()}`,
      },
      body: JSON.stringify(createPayload),
    });
    expect(resA1.status).toBe(201);

    // Same SKU in same tenant -> 409 DUPLICATE_RESOURCE
    const resA2 = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `prod-a2-${randomUUID()}`,
      },
      body: JSON.stringify(createPayload),
    });
    expect(resA2.status).toBe(409);

    // Identical SKU in Tenant B -> 201
    const resB = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantBId,
        [HEADER_IDEMPOTENCY_KEY]: `prod-b1-${randomUUID()}`,
      },
      body: JSON.stringify(createPayload),
    });
    expect(resB.status).toBe(201);

    // PERM-062: CLIENT_OWNER receives costPriceMinor; OPERATIONS_EXECUTIVE does not
    const ownerListRes = await fetch(`${baseUrl}/api/v1/products?search=KURTI-01`, {
      headers: {
        cookie: toCookieHeader(clientJar),
        [HEADER_TENANT_ID]: tenantAId,
      },
    });
    expect(ownerListRes.status).toBe(200);
    const ownerList = (await ownerListRes.json()) as {
      data: Array<{ variants: Array<{ costPriceMinor?: number }> }>;
    };
    expect(ownerList.data[0]?.variants[0]?.costPriceMinor).toBe(85000);

    const execListRes = await fetch(`${baseUrl}/api/v1/products?search=KURTI-01`, {
      headers: {
        cookie: toCookieHeader(execJar),
        [HEADER_TENANT_ID]: tenantAId,
      },
    });
    expect(execListRes.status).toBe(200);
    const execList = (await execListRes.json()) as {
      data: Array<{ variants: Array<Record<string, unknown>> }>;
    };
    expect('costPriceMinor' in (execList.data[0]?.variants[0] ?? {})).toBe(false);

    // Atomic CSV import with duplicate SKU aborts cleanly without mutating DB & generates downloadable error report
    const badCsv = [
      'product_name,sku,variant_name,selling_price_bdt,stock_quantity',
      'Clean Row Should Rollback,ATOM-CLEAN-01,Std,990.50,5',
      'Bad Duplicate,KURTI-01,Rose Gold M,1500,5',
    ].join('\n');

    const importRes = await fetch(`${baseUrl}/api/v1/products/import`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `csv-imp-${randomUUID()}`,
      },
      body: JSON.stringify({ csvContent: badCsv, mode: 'ATOMIC_ALL_OR_NOTHING' }),
    });
    expect(importRes.status).toBe(201);
    const importJson = (await importRes.json()) as {
      data: { importedCount: number; failedCount: number; errorReportUrl: string | null };
    };
    expect(importJson.data.importedCount).toBe(0);
    expect(importJson.data.failedCount).toBe(1);
    expect(importJson.data.errorReportUrl).toBeTruthy();

    // Verify clean row was NOT inserted during failed atomic import
    const checkClean = await fetch(`${baseUrl}/api/v1/products?search=ATOM-CLEAN-01`, {
      headers: { cookie: toCookieHeader(clientJar), [HEADER_TENANT_ID]: tenantAId },
    });
    const checkJson = (await checkClean.json()) as { data: unknown[] };
    expect(checkJson.data).toHaveLength(0);

    // Download generated CSV error report URL cleanly
    const downloadUrl = importJson.data.errorReportUrl!.replace('http://localhost:4000', baseUrl);
    const dlRes = await fetch(downloadUrl);
    expect(dlRes.status).toBe(200);
    const dlText = await dlRes.text();
    expect(dlText).toContain('KURTI-01');
  });

  it('prevents concurrent last-unit overselling, deduplicates via Idempotency-Key (TEST-021), preserves historical price snapshots (TEST-022), and tracks 10->8->7->9 stock ledger (TEST-048)', async () => {
    const opsJar = await loginCookie('ops@local.operixbd.com', 'OperixDev#2026');
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // 1. Create product with stock 10 @ BDT 1,200.00
    const createProdRes = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `prod-ledger-${randomUUID()}`,
      },
      body: JSON.stringify({
        name: 'Rajshahi Katan Saree',
        variants: [
          {
            sku: 'KATAN-LEDGER-01',
            variantName: 'Maroon Zari',
            sellingPriceMinor: 120000,
            stockQuantity: 10,
            lowStockThreshold: 2,
          },
        ],
      }),
    });
    expect(createProdRes.status).toBe(201);
    const { data: product } = (await createProdRes.json()) as {
      data: { id: string; variants: Array<{ id: string }> };
    };
    const variantId = product.variants[0]!.id;

    // 2. Exec creates Inbox-linked order for qty 2 -> stock becomes 8
    const idemOrderKey = `ord-idem-${randomUUID()}`;
    const orderPayload = {
      customerId: customerAId,
      sourceConversationId: assignedConvoId,
      paymentMethod: 'COD',
      items: [{ productVariantId: variantId, quantity: 2 }],
      shippingAddress: {
        recipientName: 'Farhana Akter',
        phone: '01712345678',
        district: 'Dhaka',
        area: 'Banani',
        addressLine: 'House 24, Road 11',
      },
      discountMinor: 5000,
      deliveryFeeMinor: 7000,
    };

    const ordRes1 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: idemOrderKey,
      },
      body: JSON.stringify(orderPayload),
    });
    expect(ordRes1.status).toBe(201);
    const { data: ord1 } = (await ordRes1.json()) as {
      data: {
        id: string;
        orderNumber: string;
        subtotalMinor: number;
        totalMinor: number;
        status: string;
      };
    };
    expect(ord1.subtotalMinor).toBe(240000);
    expect(ord1.totalMinor).toBe(242000);
    expect(ord1.status).toBe('PENDING_VERIFICATION');

    // Replay same Idempotency-Key -> returns identical order without deducting extra stock
    const ordReplay = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: idemOrderKey,
      },
      body: JSON.stringify(orderPayload),
    });
    const { data: ordReplayData } = (await ordReplay.json()) as { data: { id: string } };
    expect(ordReplayData.id).toBe(ord1.id);

    // Linked order appears on Inbox conversation detail (GET /conversations/:id)
    const convoDetailRes = await fetch(`${baseUrl}/api/v1/conversations/${assignedConvoId}`, {
      headers: { cookie: toCookieHeader(execJar), [HEADER_TENANT_ID]: tenantAId },
    });
    expect(convoDetailRes.status).toBe(200);
    const convoDetail = (await convoDetailRes.json()) as {
      data: { linkedOrders: Array<{ id: string; orderNumber: string }> };
    };
    expect(convoDetail.data.linkedOrders.some((lo) => lo.id === ord1.id)).toBe(true);

    // 3. Edit product selling price to 180000 -> historical order_items stays 120000 (TEST-022)
    const patchProd = await fetch(`${baseUrl}/api/v1/products/${product.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
      },
      body: JSON.stringify({ variants: [{ id: variantId, sellingPriceMinor: 180000 }] }),
    });
    expect(patchProd.status).toBe(200);

    const ordAfterPriceEdit = await fetch(`${baseUrl}/api/v1/orders/${ord1.id}`, {
      headers: { cookie: toCookieHeader(execJar), [HEADER_TENANT_ID]: tenantAId },
    });
    const ordHistJson = (await ordAfterPriceEdit.json()) as {
      data: { items: Array<{ unitPriceMinor: number }> };
    };
    expect(ordHistJson.data.items[0]?.unitPriceMinor).toBe(120000);

    // 4. Manual stock adjustment -1 (8 -> 7)
    const adjRes = await fetch(
      `${baseUrl}/api/v1/products/${product.id}/variants/${variantId}/adjust-stock`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(opsJar),
          'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: `adj-${randomUUID()}`,
        },
        body: JSON.stringify({ quantityDelta: -1, reason: 'Showroom sample piece removed' }),
      },
    );
    expect(adjRes.status).toBe(201);
    const adjJson = (await adjRes.json()) as { data: { stockQuantity: number } };
    expect(adjJson.data.stockQuantity).toBe(7);

    // 5. Immediate cancel on PENDING_VERIFICATION below threshold releases qty 2 (7 -> 9) (TEST-048)
    const cancelRes = await fetch(`${baseUrl}/api/v1/orders/${ord1.id}/cancel-request`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `cancel-${randomUUID()}`,
      },
      body: JSON.stringify({ reason: 'Customer requested cancellation before dispatch' }),
    });
    expect(cancelRes.status).toBe(201);
    const cancelJson = (await cancelRes.json()) as {
      data: { approvalRequired: boolean; order: { status: string } };
    };
    expect(cancelJson.data.approvalRequired).toBe(false);
    expect(cancelJson.data.order.status).toBe('CANCELLED');

    const movementsRes = await fetch(`${baseUrl}/api/v1/inventory/movements?variantId=${variantId}`, {
      headers: { cookie: toCookieHeader(opsJar), [HEADER_TENANT_ID]: tenantAId },
    });
    const movementsJson = (await movementsRes.json()) as {
      data: Array<{ balanceAfter: number }>;
    };
    // Sorted DESC -> 9, 7, 8, 10
    expect(movementsJson.data.map((m) => m.balanceAfter)).toEqual([9, 7, 8, 10]);

    // 6. Concurrency test: create 1-stock variant and race 2 orders simultaneously -> exactly 1 succeeds, 1 fails 422 INSUFFICIENT_STOCK
    const lastUnitProdRes = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
        [HEADER_IDEMPOTENCY_KEY]: `prod-race-${randomUUID()}`,
      },
      body: JSON.stringify({
        name: 'Limited Edition Zari',
        variants: [
          {
            sku: 'LAST-ONE-01',
            variantName: 'Limited',
            sellingPriceMinor: 600000,
            stockQuantity: 1,
          },
        ],
      }),
    });
    const { data: lastProd } = (await lastUnitProdRes.json()) as {
      data: { variants: Array<{ id: string }> };
    };
    const raceVariantId = lastProd.variants[0]!.id;

    const placeRaceOrder = () =>
      fetch(`${baseUrl}/api/v1/orders`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(opsJar),
          'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: `race-${randomUUID()}`,
        },
        body: JSON.stringify({
          customerId: customerAId,
          paymentMethod: 'COD',
          items: [{ productVariantId: raceVariantId, quantity: 1 }],
          shippingAddress: {
            recipientName: 'Race Test',
            phone: '01812345678',
            district: 'Dhaka',
            area: 'Gulshan',
            addressLine: 'Road 71, House 9',
          },
          deliveryFeeMinor: 0,
          confirmDuplicate: true,
        }),
      });

    const [r1, r2] = await Promise.all([placeRaceOrder(), placeRaceOrder()]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 422]);

    const winnerBody = (await (r1.status === 201 ? r1 : r2).json()) as {
      data: { id: string; status: string };
    };
    const loserText = await (r1.status === 422 ? r1 : r2).text();
    expect(loserText).toContain('INSUFFICIENT_STOCK');

    // 7. Invalid state transition rejected (422) & HIGH_VALUE_CANCEL approval workflow verified
    const illegalTransition = await fetch(`${baseUrl}/api/v1/orders/${winnerBody.data.id}/status`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
      },
      body: JSON.stringify({ toStatus: 'DELIVERED' }),
    });
    expect(illegalTransition.status).toBe(422);

    // Winner total is 600,000 poysha > 500,000 threshold -> cancel request triggers client_approvals ON_HOLD
    const highCancel = await fetch(
      `${baseUrl}/api/v1/orders/${winnerBody.data.id}/cancel-request`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(opsJar),
          'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
          [HEADER_TENANT_ID]: tenantAId,
          [HEADER_IDEMPOTENCY_KEY]: `hi-cancel-${randomUUID()}`,
        },
        body: JSON.stringify({ reason: 'High value order cancel request' }),
      },
    );
    expect(highCancel.status).toBe(201);
    const highCancelJson = (await highCancel.json()) as {
      data: { approvalRequired: boolean; approvalId: string; order: { status: string } };
    };
    expect(highCancelJson.data.approvalRequired).toBe(true);
    expect(highCancelJson.data.order.status).toBe('ON_HOLD');

    const approveRes = await fetch(
      `${baseUrl}/api/v1/orders/${winnerBody.data.id}/cancel-approve`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(opsJar),
          'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
          [HEADER_TENANT_ID]: tenantAId,
        },
        body: JSON.stringify({ decision: 'APPROVED', reason: 'Confirmed cancel with buyer' }),
      },
    );
    expect(approveRes.status).toBe(201);
    const approvedOrder = (await approveRes.json()) as { data: { status: string } };
    expect(approvedOrder.data.status).toBe('CANCELLED');
  });
});
