import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  COOKIE_CSRF_TOKEN,
  HEADER_IDEMPOTENCY_KEY,
  HEADER_TENANT_ID,
} from '@operix/config';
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
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedPhase09CatalogOrders } from '../../core/database/seeds/phase09-catalog-orders.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import type { CourierHttpFetch } from '../../integrations/couriers/courier-provider.interface.js';
import { CourierRegistryService } from './courier-registry.service.js';

function resolvePhase11TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase11_test';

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

describe('Phase 11 Courier, Tracking & Returns Integration Tests (TEST-033, 034, 039, 040 & RLS)', () => {
  const { migratorUrl, appUrl } = resolvePhase11TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let registry: CourierRegistryService;
  let baseUrl = '';

  let tenantAId = '';
  let customerAId = '';
  let variantId = '';
  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  const mfaBackupCodesByEmail = new Map<string, string[]>();

  async function loginUser(email: string): Promise<CookieJar> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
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

  async function authedFetch(
    jar: CookieJar,
    path: string,
    init: { method?: string; body?: unknown; idempotent?: boolean } = {},
  ) {
    const headers: Record<string, string> = {
      [HEADER_TENANT_ID]: tenantAId,
      cookie: toCookieHeader(jar),
      'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
    };
    if (init.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (init.idempotent) {
      headers[HEADER_IDEMPOTENCY_KEY] = randomUUID();
    }
    return fetch(`${baseUrl}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  }

  async function createReadyPrepaidOrder(jar: CookieJar, qty = 2) {
    const createRes = await authedFetch(jar, '/orders', {
      method: 'POST',
      idempotent: true,
      body: {
        customerId: customerAId,
        paymentMethod: 'PREPAID_MFS',
        deliveryFeeMinor: 7000,
        items: [{ productVariantId: variantId, quantity: qty }],
        confirmDuplicate: true,
        shippingAddress: {
          recipientName: 'Farhana Akter',
          phone: '01712345678',
          district: 'Dhaka',
          area: 'Banani',
          addressLine: 'House 24 Road 11 Banani Dhaka',
        },
      },
    });
    expect(createRes.status).toBe(201);
    const { data: order } = (await createRes.json()) as {
      data: { id: string; orderNumber: string; items: Array<{ id: string; quantity: number }> };
    };

    const rtsRes = await authedFetch(jar, `/orders/${order.id}/status`, {
      method: 'POST',
      body: { toStatus: 'READY_TO_SHIP', reason: 'Confirmed prepaid ready to dispatch' },
    });
    expect(rtsRes.status).toBe(201);
    return order;
  }

  beforeAll(async () => {
    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = process.env.NODE_ENV;

    process.env.DATABASE_URL = appUrl;
    process.env.DATABASE_MIGRATOR_URL = migratorUrl;
    process.env.NODE_ENV = 'test';

    await ensureDatabase(migratorUrl);
    migratorPool = new Pool({ connectionString: migratorUrl, max: 4 });
    await migratorPool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );
    await runMigrations(migratorUrl);

    await seedRbacCatalog(migratorUrl);
    await seedPhase04Reference(migratorUrl);
    const tenants = await seedDevTenants(migratorUrl);
    await seedDevAuthUsers(migratorUrl);
    const cust = await seedPhase05Customers(migratorUrl);
    await seedPhase06Inbox(migratorUrl);
    const cat = await seedPhase09CatalogOrders(migratorUrl);

    tenantAId = tenants.tenantAId;
    customerAId = cust.seededCustomerIds[0]!;
    variantId = cat.variantIds[0]!;

    // Seed active Growth subscription for tenantAId so @RequireEntitlement passes
    const planRes = await migratorPool.query<{ id: string }>(
      `SELECT id FROM plans WHERE code = 'GROWTH' LIMIT 1`,
    );
    const growthPlanId = planRes.rows[0]?.id;
    if (growthPlanId) {
      const subCheck = await migratorPool.query(
        'SELECT id FROM subscriptions WHERE tenant_id = $1 LIMIT 1',
        [tenantAId],
      );
      if (subCheck.rows.length === 0) {
        const now = new Date();
        const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        await migratorPool.query(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_start, current_period_end)
           VALUES ($1, $2, 'ACTIVE', 'MONTHLY', $3, $4)`,
          [tenantAId, growthPlanId, now, end],
        );
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    configureApiApp(app);
    await app.init();
    await app.listen(0);

    registry = app.get(CourierRegistryService);
    baseUrl = (await app.getUrl()).replace('127.0.0.1', 'localhost');
  }, 90000);

  afterAll(async () => {
    if (registry) {
      registry.setHttpFetcherForTesting(null);
    }
    if (app) {
      await app.close();
    }
    if (migratorPool) {
      await migratorPool.end();
    }
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
    if (prevMigratorUrl !== undefined) process.env.DATABASE_MIGRATOR_URL = prevMigratorUrl;
    else delete process.env.DATABASE_MIGRATOR_URL;
    if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
    else delete process.env.NODE_ENV;
  });

  it('passes verify-rls.sql (0 rows) and enforces append-only REVOKE on shipment_events, courier_settlements, return_approvals', async () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
    const sqlQuery = readFileSync(resolve(repoRoot, 'scripts/security/verify-rls.sql'), 'utf8');
    const rlsRes = await migratorPool.query(sqlQuery);
    expect(rlsRes.rows).toHaveLength(0);

    const appPool = new Pool({ connectionString: appUrl, max: 1 });
    try {
      await expect(
        appPool.query(`UPDATE shipment_events SET raw_status = 'tampered'`),
      ).rejects.toThrow(/permission denied/i);
      await expect(appPool.query(`DELETE FROM courier_settlements`)).rejects.toThrow(
        /permission denied/i,
      );
      await expect(appPool.query(`DELETE FROM return_approvals`)).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      await appPool.end();
    }
  });

  it('saves encrypted credentials without leakage, flags timeout as UNKNOWN, blocks double-booking, and reconciles via status_by_invoice (TEST-033, TEST-034)', async () => {
    const opsMgrJar = await loginUser('ops@local.operixbd.com');
    const execJar = await loginUser('exec@local.operixbd.com');

    // 1. Save Steadfast account and confirm plaintext credentials are NEVER exposed
    const saveAccRes = await authedFetch(opsMgrJar, '/couriers/accounts', {
      method: 'POST',
      body: {
        providerCode: 'STEADFAST',
        accountLabel: 'Steadfast Test Merchant',
        ownershipType: 'CLIENT_OWNED',
        credentials: {
          apiKey: 'secret-sf-key-9999',
          secretKey: 'super-secret-sf-8888',
          webhookSecret: 'wh-sf-token-1234',
        },
        isDefault: true,
      },
    });
    expect(saveAccRes.status).toBe(201);
    const saveAccJson = (await saveAccRes.json()) as {
      data: {
        id: string;
        hasCredentials: boolean;
        credentialHints: Record<string, string>;
      };
    };
    const rawAccString = JSON.stringify(saveAccJson);
    expect(rawAccString).not.toContain('secret-sf-key-9999');
    expect(rawAccString).not.toContain('super-secret-sf-8888');
    expect(saveAccJson.data.hasCredentials).toBe(true);
    expect(saveAccJson.data.credentialHints.apiKey).toBe('••••9999');

    // 2. Create READY_TO_SHIP order assigned to exec & simulate timeout on Steadfast booking
    const order = await createReadyPrepaidOrder(execJar, 1);

    let callCount = 0;
    const timeoutThenReconcileFetch: CourierHttpFetch = async (url) => {
      callCount += 1;
      if (url.includes('/create_order')) {
        throw new Error('Gateway timeout 504 simulated');
      }
      if (url.includes(`/status_by_invoice/${order.orderNumber}`)) {
        const body = {
          status: 200,
          consignment_id: 776655,
          tracking_code: 'SF-776655',
          delivery_status: 'in_review',
        };
        return {
          status: 200,
          ok: true,
          json: async () => body,
          text: async () => JSON.stringify(body),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    registry.setHttpFetcherForTesting(timeoutThenReconcileFetch);

    const bookRes = await authedFetch(execJar, '/shipments', {
      method: 'POST',
      idempotent: true,
      body: {
        orderId: order.id,
        courierAccountId: saveAccJson.data.id,
      },
    });
    expect(bookRes.status).toBe(201);
    const { data: unknownShipment } = (await bookRes.json()) as {
      data: { id: string; status: string; reconciliationRequired: boolean };
    };
    expect(unknownShipment.status).toBe('UNKNOWN');
    expect(unknownShipment.reconciliationRequired).toBe(true);
    expect(callCount).toBe(1);

    // 3. Attempting a blind second booking for the same orderId MUST be rejected cleanly (TEST-033)
    const doubleBookRes = await authedFetch(execJar, '/shipments', {
      method: 'POST',
      idempotent: true,
      body: {
        orderId: order.id,
        courierAccountId: saveAccJson.data.id,
      },
    });
    expect([400, 409, 422]).toContain(doubleBookRes.status);

    // 4. Reconcile UNKNOWN shipment discovers existing consignment without duplicating
    const recRes = await authedFetch(execJar, `/shipments/${unknownShipment.id}/reconcile`, {
      method: 'POST',
    });
    expect(recRes.status).toBe(201);
    const { data: reconciled } = (await recRes.json()) as {
      data: {
        status: string;
        reconciliationRequired: boolean;
        externalShipmentId: string;
        trackingNumber: string;
        orderStatus: string;
      };
    };
    expect(reconciled.status).toBe('BOOKED');
    expect(reconciled.reconciliationRequired).toBe(false);
    expect(reconciled.externalShipmentId).toBe('776655');
    expect(reconciled.orderStatus).toBe('COURIER_BOOKED');

    // 5. Deliver via webhook API-153 & verify deduplication + settlement net payout calculation
    const webhookBody = {
      consignment_id: 776655,
      tracking_code: 'SF-776655',
      invoice: order.orderNumber,
      status: 'delivered',
      tracking_message: 'Delivered to customer Banani',
      event_id: 'sf-webhook-del-776655',
    };
    for (let i = 0; i < 2; i++) {
      const whRes = await fetch(`${baseUrl}/api/v1/webhooks/courier/steadfast`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer wh-sf-token-1234',
        },
        body: JSON.stringify(webhookBody),
      });
      expect(whRes.status).toBe(200);
      const whJson = (await whRes.json()) as {
        data: { deduplicated: boolean; normalizedStatus: string };
      };
      expect(whJson.data.deduplicated).toBe(i === 1);
      expect(whJson.data.normalizedStatus).toBe('DELIVERED');
    }

    const providersRes = await authedFetch(execJar, '/couriers/providers');
    const providersJson = (await providersRes.json()) as {
      data: Array<{ id: string; code: string }>;
    };
    const steadfastId = providersJson.data.find((p) => p.code === 'STEADFAST')!.id;

    const settleRes = await authedFetch(opsMgrJar, '/couriers/settlements', {
      method: 'POST',
      idempotent: true,
      body: {
        courierProviderId: steadfastId,
        shipmentId: unknownShipment.id,
        settlementReference: `STL-${randomUUID().slice(0, 8)}`,
        codCollectedMinor: 0,
        courierFeeMinor: 11000,
        settledAt: new Date().toISOString(),
      },
    });
    expect(settleRes.status).toBe(201);
  });

  it('enforces return qty cap, atomic RETURN_RESTOCK, and strict maker-checker on refunds (TEST-038, TEST-039, TEST-040)', async () => {
    const opsMgrJar = await loginUser('ops@local.operixbd.com');
    const execJar = await loginUser('exec@local.operixbd.com');
    const clientJar = await loginUser('client@local.operixbd.com');
    const ownerJar = await loginUser('owner@local.operixbd.com');

    // 1. Create order assigned to exec (qty = 2), ship via Manual Courier, mark DELIVERED
    const order = await createReadyPrepaidOrder(execJar, 2);

    const accListRes = await authedFetch(opsMgrJar, '/couriers/accounts');
    const accList = ((await accListRes.json()) as { data: Array<{ id: string; providerCode: string }> }).data;
    let manualAcc = accList.find((a) => a.providerCode === 'MANUAL');
    if (!manualAcc) {
      const mRes = await authedFetch(opsMgrJar, '/couriers/accounts', {
        method: 'POST',
        body: {
          providerCode: 'MANUAL',
          accountLabel: 'Manual Test Rider',
          ownershipType: 'OPERIX_OWNED',
          credentials: {},
        },
      });
      expect(mRes.status).toBe(201);
      manualAcc = ((await mRes.json()) as { data: { id: string; providerCode: string } }).data;
    }

    const shipRes = await authedFetch(execJar, '/shipments', {
      method: 'POST',
      idempotent: true,
      body: { orderId: order.id, courierAccountId: manualAcc.id },
    });
    expect(shipRes.status).toBe(201);
    const shipmentId = ((await shipRes.json()) as { data: { id: string } }).data.id;

    const deliverRes = await authedFetch(execJar, `/shipments/${shipmentId}/manual-event`, {
      method: 'POST',
      body: { status: 'DELIVERED', description: 'Rider delivered parcel' },
    });
    expect(deliverRes.status).toBe(201);

    // 2. Returning qty=3 when only qty=2 was ordered must fail (TEST-038)
    const db = drizzle(migratorPool, { schema });
    const [variantBefore] = await db
      .select({ stockQuantity: schema.productVariants.stockQuantity })
      .from(schema.productVariants)
      .where(and(eq(schema.productVariants.tenantId, tenantAId), eq(schema.productVariants.id, variantId)))
      .limit(1);

    const orderItem = order.items[0]!;
    const badQtyRes = await authedFetch(execJar, '/returns', {
      method: 'POST',
      idempotent: true,
      body: {
        orderId: order.id,
        requestType: 'RETURN_REFUND',
        reasonCode: 'DAMAGED_ON_ARRIVAL',
        items: [{ orderItemId: orderItem.id, quantityRequested: 3 }],
      },
    });
    expect(badQtyRes.status).toBe(422);

    // 3. Presign & upload 1x valid PNG damage evidence, then create valid return for 1 unit
    const presignRes = await authedFetch(execJar, '/returns/evidences/presign', {
      method: 'POST',
      body: { fileName: 'damage.png', mimeType: 'image/png', sizeBytes: 64 },
    });
    expect(presignRes.status).toBe(201);
    const { data: presign } = (await presignRes.json()) as {
      data: { uploadUrl: string; objectKey: string };
    };
    const minimalPng = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de',
      'hex',
    );
    const putEv = await fetch(presign.uploadUrl.replace('http://localhost:4000', baseUrl), {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: minimalPng,
    });
    expect(putEv.status).toBe(200);

    const retRes = await authedFetch(execJar, '/returns', {
      method: 'POST',
      idempotent: true,
      body: {
        orderId: order.id,
        requestType: 'RETURN_REFUND',
        reasonCode: 'DAMAGED_ON_ARRIVAL',
        reasonDetails: 'Broken zipper on arrival',
        items: [{ orderItemId: orderItem.id, quantityRequested: 1 }],
        evidences: [{ objectKey: presign.objectKey, mimeType: 'image/png' }],
      },
    });
    expect(retRes.status).toBe(201);
    const { data: retDetail } = (await retRes.json()) as {
      data: {
        id: string;
        eligibleRefundMinor: number;
        items: Array<{ id: string }>;
        evidences: Array<{ signedUrl: string }>;
      };
    };
    expect(retDetail.evidences[0]?.signedUrl).toContain('sig=');

    // 4. Client approves return, Ops Manager receives & restocks +1 variant atomically (TEST-040)
    const appRetRes = await authedFetch(clientJar, `/returns/${retDetail.id}/approve`, {
      method: 'POST',
      body: { comments: 'Approved by seller' },
    });
    expect(appRetRes.status).toBe(201);

    const recRetRes = await authedFetch(opsMgrJar, `/returns/${retDetail.id}/receive`, {
      method: 'POST',
      idempotent: true,
      body: {
        receivedCondition: 'GOOD',
        items: [{ returnItemId: retDetail.items[0]!.id, quantityReceived: 1, restockApproved: true }],
      },
    });
    expect(recRetRes.status).toBe(201);

    const [variantAfter] = await db
      .select({ stockQuantity: schema.productVariants.stockQuantity })
      .from(schema.productVariants)
      .where(and(eq(schema.productVariants.tenantId, tenantAId), eq(schema.productVariants.id, variantId)))
      .limit(1);
    expect(variantAfter!.stockQuantity).toBe(variantBefore!.stockQuantity + 1);

    // 5. Ops Manager requests refund; Ops Manager CANNOT self-approve (403 MAKER_CHECKER_VIOLATION) (TEST-039)
    const reqRefundRes = await authedFetch(opsMgrJar, `/returns/${retDetail.id}/refunds`, {
      method: 'POST',
      idempotent: true,
      body: { method: 'BKASH', notes: 'Refund 1 returned unit' },
    });
    expect(reqRefundRes.status).toBe(201);
    const { data: refundRow } = (await reqRefundRes.json()) as { data: { id: string } };

    const selfApproveRes = await authedFetch(opsMgrJar, `/refunds/${refundRow.id}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { notes: 'Self approve attempt' },
    });
    expect(selfApproveRes.status).toBe(403);

    // Client Owner approves (distinct actor + clears client_approvals gate), Platform Owner/Finance executes
    const distinctApproveRes = await authedFetch(clientJar, `/refunds/${refundRow.id}/approve`, {
      method: 'POST',
      idempotent: true,
      body: { notes: 'Client verified refund amount' },
    });
    expect(distinctApproveRes.status).toBe(201);

    const execRefundRes = await authedFetch(ownerJar, `/refunds/${refundRow.id}/execute`, {
      method: 'POST',
      idempotent: true,
      body: { providerReference: 'BKASH-TX-889900', notes: 'Payout completed' },
    });
    expect(execRefundRes.status).toBe(201);
    const { data: executedRefund } = (await execRefundRes.json()) as {
      data: { status: string; providerReference: string };
    };
    expect(executedRefund.status).toBe('COMPLETED');
    expect(executedRefund.providerReference).toBe('BKASH-TX-889900');
  });
});
