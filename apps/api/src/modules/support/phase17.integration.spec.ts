import { randomUUID } from 'node:crypto';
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
import { seedPhase17PortalSupport } from '../../core/database/seeds/phase17-portal-support.seed.js';

function resolvePhase17TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase17_test';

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

describe('Phase 17 Portal Isolation, Approvals & Support Tickets Integration (TEST-063, TEST-064, TEST-111, TEST-112)', () => {
  const { migratorUrl, appUrl } = resolvePhase17TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app: INestApplication;
  let baseUrl = '';

  let tenantAId = '';
  let tenantBId = '';
  let ownerUserId = '';
  let sampleTicketId = '';

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureCleanDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    const seed17 = await seedPhase17PortalSupport(migratorUrl);
    sampleTicketId = seed17.sampleTicketId;
    const seededTenants = await seedDevTenants(migratorUrl);
    tenantAId = seededTenants.tenantAId;
    tenantBId = seededTenants.tenantBId;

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

    for (const email of ['owner@local.operixbd.com']) {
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

  const mfaSecrets = new Map<string, string>();

  async function loginUser(email: string): Promise<CookieJar> {
    let jar: CookieJar = {};
    const r = await apiFetch(jar, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'OperixDev#2026' }),
    });
    expect(r.res.status).toBe(200);
    jar = r.jar;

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
    return jar;
  }

  it('[TEST-063] enforces cross-tenant, cross-surface, CLIENT_FINANCE_VIEWER, and portalShowConversations boundaries', async () => {
    const ownerJar = await loginUser('owner@local.operixbd.com');
    const clientOwnerJar = await loginUser('client@local.operixbd.com');
    const clientFinanceJar = await loginUser('client.finance@local.operixbd.com');

    // Cross-tenant attempts by Client A against Tenant B
    for (const path of [
      '/api/v1/orders',
      '/api/v1/conversations',
      '/api/v1/invoices',
      '/api/v1/tickets',
      '/api/v1/portal/approvals',
    ]) {
      const res = await apiFetch(clientOwnerJar, path, { tenantId: tenantBId });
      expect([403, 404]).toContain(res.res.status);
    }

    // Cross-surface internal route attempts by Client A
    for (const path of [
      '/api/v1/crm/leads',
      '/api/v1/employees',
      '/api/v1/expenses',
      '/api/v1/finance/overview',
      '/api/v1/finance/profitability',
    ]) {
      const res = await apiFetch(clientOwnerJar, path, { tenantId: tenantAId });
      expect(res.res.status).toBe(403);
    }

    // CLIENT_FINANCE_VIEWER read invoices/tickets succeeds, but restricted writes fail with 403
    const invList = await apiFetch(clientFinanceJar, '/api/v1/invoices', { tenantId: tenantAId });
    expect(invList.res.status).toBe(200);

    const blockedOrderCreate = await apiFetch(clientFinanceJar, '/api/v1/orders', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({}),
    });
    expect(blockedOrderCreate.res.status).toBe(403);

    const blockedInvite = await apiFetch(clientFinanceJar, '/api/v1/portal/members/invite', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({ email: 'new@example.com', roleCode: 'CLIENT_STAFF' }),
    });
    expect(blockedInvite.res.status).toBe(403);

    const blockedTicketCreate = await apiFetch(clientFinanceJar, '/api/v1/tickets', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        category: 'GENERAL',
        priority: 'NORMAL',
        subject: 'Unauthorized viewer ticket',
        body: 'Should not be permitted',
      }),
    });
    expect(blockedTicketCreate.res.status).toBe(403);

    // portalShowConversations = false blocks client GET /conversations (MOD-011 section 14)
    const hideInbox = await apiFetch(ownerJar, `/api/v1/clients/${tenantAId}/settings`, {
      method: 'PATCH',
      tenantId: tenantAId,
      body: JSON.stringify({ portalShowConversations: false }),
    });
    expect(hideInbox.res.status).toBe(200);

    const blockedConvoRead = await apiFetch(clientOwnerJar, '/api/v1/conversations', {
      tenantId: tenantAId,
    });
    expect(blockedConvoRead.res.status).toBe(403);

    // Re-enable for remaining tests
    const showInbox = await apiFetch(ownerJar, `/api/v1/clients/${tenantAId}/settings`, {
      method: 'PATCH',
      tenantId: tenantAId,
      body: JSON.stringify({ portalShowConversations: true }),
    });
    expect(showInbox.res.status).toBe(200);

    // DB grants verification: operix_app cannot UPDATE support_messages or DELETE ticket_events
    const tx = await appPool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantAId]);
      await tx.query('SAVEPOINT sp1');
      await expect(
        tx.query(`UPDATE support_messages SET body = 'tampered'`),
      ).rejects.toThrow();
      await tx.query('ROLLBACK TO SAVEPOINT sp1');

      await tx.query('SAVEPOINT sp2');
      await expect(tx.query(`DELETE FROM ticket_events`)).rejects.toThrow();
      await tx.query('ROLLBACK TO SAVEPOINT sp2');
      await tx.query('COMMIT');
    } finally {
      tx.release();
    }
  });

  it('[TEST-064] enforces single-use POST /portal/approvals/:id/decide (409 on replay) and updates downstream entity', async () => {
    const clientOwnerJar = await loginUser('client@local.operixbd.com');

    // Create a clean ON_HOLD order + PENDING HIGH_VALUE_CANCEL client_approval
    const orderRows = await migratorPool.query<{
      id: string;
      customer_id: string;
      shipping_address_snapshot: Record<string, unknown>;
    }>(
      `SELECT id, customer_id, shipping_address_snapshot FROM orders WHERE tenant_id = $1 LIMIT 1`,
      [tenantAId],
    );
    const seedOrder = orderRows.rows[0]!;

    const insertedOrder = await migratorPool.query<{ id: string }>(
      `INSERT INTO orders (
         tenant_id, order_number, customer_id, status, payment_method,
         subtotal_minor, discount_minor, delivery_fee_minor, total_minor, cod_collectible_minor,
         shipping_address_snapshot, created_by
       )
       VALUES (
         $1, 'OPX-ORD-P17CANCEL', $2, 'ON_HOLD', 'COD',
         600000, 0, 6000, 606000, 606000,
         $3::jsonb, $4
       )
       RETURNING id`,
      [
        tenantAId,
        seedOrder.customer_id,
        JSON.stringify(seedOrder.shipping_address_snapshot),
        ownerUserId,
      ],
    );
    const cancelOrderId = insertedOrder.rows[0]!.id;

    const insertedApproval = await migratorPool.query<{ id: string }>(
      `INSERT INTO client_approvals (tenant_id, approval_type, entity_type, entity_id, requested_by, status, payload_snapshot)
       VALUES ($1, 'HIGH_VALUE_CANCEL', 'order', $2, $3, 'PENDING', '{"orderNumber":"OPX-ORD-P17CANCEL","previousStatus":"CONFIRMED","reason":"Customer requested cancel"}'::jsonb)
       RETURNING id`,
      [tenantAId, cancelOrderId, ownerUserId],
    );
    const approvalId = insertedApproval.rows[0]!.id;

    // Decide APPROVED via API-139
    const firstDecide = await apiFetch(
      clientOwnerJar,
      `/api/v1/portal/approvals/${approvalId}/decide`,
      {
        method: 'POST',
        tenantId: tenantAId,
        body: JSON.stringify({
          decision: 'APPROVED',
          reason: 'Confirmed with customer via WhatsApp voice note.',
        }),
      },
    );
    expect(firstDecide.res.status).toBe(201);
    const decideData = firstDecide.body?.data as {
      approval: { status: string };
      downstreamEntityStatus: string;
    };
    expect(decideData.approval.status).toBe('APPROVED');
    expect(decideData.downstreamEntityStatus).toBe('CANCELLED');

    // Replay decision with new Idempotency-Key -> 409 APPROVAL_ALREADY_PROCESSED
    const replayDecide = await apiFetch(
      clientOwnerJar,
      `/api/v1/portal/approvals/${approvalId}/decide`,
      {
        method: 'POST',
        tenantId: tenantAId,
        body: JSON.stringify({
          decision: 'REJECTED',
          reason: 'Attempting duplicate decision override',
        }),
      },
    );
    expect(replayDecide.res.status).toBe(409);
  });

  it('[TEST-111, TEST-112] enforces support ticket internal-note isolation, WAITING_ON_CLIENT SLA pause/resume, and once-only CSAT', async () => {
    const clientOwnerJar = await loginUser('client@local.operixbd.com');
    const supportJar = await loginUser('support@local.operixbd.com');

    // Verify seeded sample ticket strips INTERNAL message from client view
    const clientSeedView = await apiFetch(clientOwnerJar, `/api/v1/tickets/${sampleTicketId}`, {
      tenantId: tenantAId,
    });
    expect(clientSeedView.res.status).toBe(200);
    const seedMsgsClient = (
      clientSeedView.body?.data as { messages: Array<{ isInternalNote: boolean; body: string }> }
    ).messages;
    expect(seedMsgsClient.some((m) => m.isInternalNote)).toBe(false);
    expect(seedMsgsClient.some((m) => m.body.includes('INTERNAL:'))).toBe(false);

    // Client creates fresh ticket -> SLA STARTED recorded
    const createRes = await apiFetch(clientOwnerJar, '/api/v1/tickets', {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        category: 'ORDERS_DELIVERY',
        priority: 'HIGH',
        subject: 'Urgent RedX courier parcel inquiry',
        body: 'Parcel tracking is stuck at Dhaka hub for 48 hours.',
      }),
    });
    expect(createRes.res.status).toBe(201);
    const ticket = createRes.body?.data as { id: string; ticketNumber: string; status: string };
    expect(ticket.ticketNumber).toMatch(/^TKT-\d{4}-\d{4}$/);
    expect(ticket.status).toBe('OPEN');

    // Client attempting to post isInternalNote: true -> 403 PERMISSION_DENIED (TEST-112)
    const clientInternalAttempt = await apiFetch(
      clientOwnerJar,
      `/api/v1/tickets/${ticket.id}/messages`,
      {
        method: 'POST',
        tenantId: tenantAId,
        body: JSON.stringify({ body: 'Forcing internal note', isInternalNote: true }),
      },
    );
    expect(clientInternalAttempt.res.status).toBe(403);

    // Staff posts private internal note + public reply
    const staffInternal = await apiFetch(supportJar, `/api/v1/tickets/${ticket.id}/messages`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        body: 'SECRET_STAFF_DIAGNOSTIC: Hub supervisor contacted',
        isInternalNote: true,
      }),
    });
    expect(staffInternal.res.status).toBe(201);

    const staffPublic = await apiFetch(supportJar, `/api/v1/tickets/${ticket.id}/messages`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({
        body: 'We contacted RedX hub and requested alternate contact confirmation.',
        isInternalNote: false,
      }),
    });
    expect(staffPublic.res.status).toBe(201);

    // Staff transitions to WAITING_ON_CLIENT -> pauses SLA clock
    const pauseRes = await apiFetch(supportJar, `/api/v1/tickets/${ticket.id}/status`, {
      method: 'PATCH',
      tenantId: tenantAId,
      body: JSON.stringify({ status: 'WAITING_ON_CLIENT', reason: 'Awaiting alternate phone' }),
    });
    expect(pauseRes.res.status).toBe(200);
    expect((pauseRes.body?.data as { status: string }).status).toBe('WAITING_ON_CLIENT');

    // Client reads ticket -> receives public messages ONLY, ZERO internal notes (TEST-111)
    const clientDetail = await apiFetch(clientOwnerJar, `/api/v1/tickets/${ticket.id}`, {
      tenantId: tenantAId,
    });
    expect(clientDetail.res.status).toBe(200);
    const msgs = (
      clientDetail.body?.data as { messages: Array<{ body: string; isInternalNote: boolean }> }
    ).messages;
    expect(msgs.some((m) => m.body.includes('SECRET_STAFF_DIAGNOSTIC'))).toBe(false);
    expect(msgs.some((m) => m.isInternalNote)).toBe(false);
    expect(msgs.some((m) => m.body.includes('RedX hub'))).toBe(true);

    // Client replies -> auto-resumes to IN_PROGRESS and logs SLA RESUMED
    const clientReply = await apiFetch(clientOwnerJar, `/api/v1/tickets/${ticket.id}/messages`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({ body: 'Alternate number is 01711223344.', isInternalNote: false }),
    });
    expect(clientReply.res.status).toBe(201);
    expect((clientReply.body?.data as { status: string }).status).toBe('IN_PROGRESS');

    const slaEventsRes = await migratorPool.query<{ event_type: string }>(
      `SELECT event_type FROM sla_events WHERE entity_type = 'support_ticket' AND entity_id = $1 ORDER BY occurred_at ASC`,
      [ticket.id],
    );
    expect(slaEventsRes.rows.map((r) => r.event_type)).toEqual(['STARTED', 'PAUSED', 'RESUMED']);

    // Resolve -> Client submits CSAT 5/5 once -> second attempt returns 409
    const resolveRes = await apiFetch(supportJar, `/api/v1/tickets/${ticket.id}/status`, {
      method: 'PATCH',
      tenantId: tenantAId,
      body: JSON.stringify({ status: 'RESOLVED' }),
    });
    expect(resolveRes.res.status).toBe(200);

    const csat1 = await apiFetch(clientOwnerJar, `/api/v1/tickets/${ticket.id}/csat`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({ score: 5, comment: 'Very helpful support!' }),
    });
    expect(csat1.res.status).toBe(201);
    expect((csat1.body?.data as { status: string; csatScore: number }).status).toBe('CLOSED');
    expect((csat1.body?.data as { csatScore: number }).csatScore).toBe(5);

    const csat2 = await apiFetch(clientOwnerJar, `/api/v1/tickets/${ticket.id}/csat`, {
      method: 'POST',
      tenantId: tenantAId,
      body: JSON.stringify({ score: 4 }),
    });
    expect(csat2.res.status).toBe(409);
  });
});
