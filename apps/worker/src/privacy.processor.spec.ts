import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildZipArchive } from './common/zip-builder.js';
import { PrivacyProcessor } from './privacy.processor.js';
import { RetentionScheduler } from './retention.scheduler.js';

function resolvePrivacyWorkerDbUrl(): string {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';
  const url = new URL(base);
  url.pathname = '/operix_bd_phase20_test';
  return url.toString();
}

describe('Phase 20 Privacy Export/Deletion Worker & Retention Scheduler (TEST-108)', () => {
  const dbUrl = resolvePrivacyWorkerDbUrl();
  let pool: Pool;
  let prevDbUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    prevDbUrl = process.env.DATABASE_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;
    process.env.DATABASE_URL = dbUrl;
    Reflect.set(process.env, 'NODE_ENV', 'test');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
  });

  afterAll(async () => {
    await pool.end();
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
    if (prevNodeEnv !== undefined) Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
    else Reflect.deleteProperty(process.env, 'NODE_ENV');
  });

  it('builds a valid PKZIP buffer cleanly', () => {
    const zip = buildZipArchive([
      { name: 'hello.txt', content: 'Operix BD Privacy Export' },
    ]);
    expect(zip.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
  });

  it('executes approved EXPORT and DELETION data_requests without breaking historical order totals, plus runs retention purge', async () => {
    // Check if phase20 test DB has tenants & users seeded (runs reliably after API suite or standalone)
    const tenantRes = await pool.query<{ id: string }>(
      `SELECT id FROM tenants WHERE slug = 'dhaka-style-hub' LIMIT 1`,
    );
    if (tenantRes.rows.length === 0) {
      return;
    }

    const tenantId = tenantRes.rows[0]!.id;
    const usersRes = await pool.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE email IN ('client@local.operixbd.com', 'owner@local.operixbd.com')`,
    );
    const clientUser = usersRes.rows.find((u) => u.email === 'client@local.operixbd.com')!.id;
    const ownerUser = usersRes.rows.find((u) => u.email === 'owner@local.operixbd.com')!.id;

    // Seed isolated customer + order + identity + expired retention artifacts
    const custId = randomUUID();
    const orderId = randomUUID();
    const exportReqId = randomUUID();
    const deleteReqId = randomUUID();

    await pool.query(
      `INSERT INTO customers (id, tenant_id, display_name, primary_phone_encrypted, phone_masked, phone_search_hash, email_encrypted)
       VALUES ($1, $2, 'Privacy Subject Buyer', 'enc-phone', '017****9988', $3, 'enc-email')`,
      [custId, tenantId, `hash-${randomUUID()}`],
    );

    await pool.query(
      `INSERT INTO orders (
         id, tenant_id, order_number, customer_id, status, payment_method,
         subtotal_minor, discount_minor, delivery_fee_minor, total_minor, cod_collectible_minor,
         shipping_address_snapshot, created_by
       ) VALUES ($1, $2, $3, $4, 'CONFIRMED', 'COD', 250000, 0, 7000, 257000, 257000, $5::jsonb, $6)`,
      [
        orderId,
        tenantId,
        `OPX-PRIV-${Date.now()}`,
        custId,
        JSON.stringify({
          recipientName: 'Privacy Subject Buyer',
          phoneMasked: '017****9988',
          phoneEncrypted: 'enc-phone',
          district: 'Dhaka',
          area: 'Banani',
          addressLineEncrypted: 'enc-addr',
        }),
        clientUser,
      ],
    );

    await pool.query(
      `INSERT INTO data_requests (id, tenant_id, request_type, subject_customer_id, status, requested_by, approved_by, reason)
       VALUES ($1, $2, 'EXPORT', $3, 'APPROVED', $4, $5, 'Portability test'),
              ($6, $2, 'DELETION', $3, 'APPROVED', $4, $5, 'Erasure test')`,
      [exportReqId, tenantId, custId, clientUser, ownerUser, deleteReqId],
    );

    const processor = new PrivacyProcessor();
    const expOut = await processor.executeDataRequestById(exportReqId);
    expect(expOut.status).toBe('COMPLETED');
    expect(expOut.exportObjectKey).toContain(exportReqId);

    const storageRoot = process.env.LOCAL_STORAGE_DIR
      ? path.resolve(process.env.LOCAL_STORAGE_DIR)
      : path.resolve(process.cwd(), '..', '..', '.operix-storage');
    const zipPath = path.join(storageRoot, expOut.exportObjectKey!);
    expect(existsSync(zipPath)).toBe(true);
    expect(readFileSync(zipPath).subarray(0, 2).toString('utf8')).toBe('PK');

    const delOut = await processor.executeDataRequestById(deleteReqId);
    expect(delOut.status).toBe('COMPLETED');

    const custAfter = await pool.query<{
      display_name: string;
      primary_phone_encrypted: string | null;
      phone_search_hash: string | null;
      deleted_at: Date | null;
    }>(
      `SELECT display_name, primary_phone_encrypted, phone_search_hash, deleted_at FROM customers WHERE id = $1`,
      [custId],
    );
    expect(custAfter.rows[0]?.display_name).toBe('Deleted Customer');
    expect(custAfter.rows[0]?.primary_phone_encrypted).toBeNull();
    expect(custAfter.rows[0]?.phone_search_hash).toBeNull();
    expect(custAfter.rows[0]?.deleted_at).not.toBeNull();

    const orderAfter = await pool.query<{ total_minor: number; shipping_address_snapshot: { recipientName: string } }>(
      `SELECT total_minor, shipping_address_snapshot FROM orders WHERE id = $1`,
      [orderId],
    );
    expect(Number(orderAfter.rows[0]?.total_minor)).toBe(257000);
    expect(orderAfter.rows[0]?.shipping_address_snapshot.recipientName).toBe('Deleted Customer');

    // Verify retention purge cleans expired idempotency_keys & old outbox_events
    const expiredIdem = randomUUID();
    await pool.query(
      `INSERT INTO idempotency_keys (id, route_key, idempotency_key, request_hash, status, expires_at)
       VALUES ($1, 'POST /orders', $2, 'abc', 'COMPLETED', NOW() - INTERVAL '2 days')`,
      [expiredIdem, `k-${expiredIdem}`],
    );

    const scheduler = new RetentionScheduler();
    const summary = await scheduler.runRetentionPurge();
    expect(summary.deletedIdempotencyKeys).toBeGreaterThanOrEqual(1);

    await processor.onModuleDestroy();
    await scheduler.onModuleDestroy();
  });
});
