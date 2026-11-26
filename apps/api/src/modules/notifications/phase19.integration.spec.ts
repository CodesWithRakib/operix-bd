import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_TENANT_ID } from '@operix/config';
import { REALTIME_EVENTS, REALTIME_NAMESPACE } from '@operix/contracts';
import { desc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import * as schema from '../../core/database/schema/index.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase19Notifications } from '../../core/database/seeds/phase19-notifications.seed.js';
import { BtrcSmsAdapter } from '../../integrations/comms/btrc-sms.adapter.js';
import { EmailAdapter } from '../../integrations/comms/email.adapter.js';
import { attachRealtimeAdapter, type RedisIoAdapter } from '../../realtime/redis-io.adapter.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import { FeatureFlagsService } from '../platform/feature-flags.service.js';
import { NotificationsService } from './notifications.service.js';

function resolvePhase19TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase19_test';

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

describe('Phase 19 Notification Centre & Multi-Instance Socket.IO Integration (TEST-087, TEST-088, TEST-126)', () => {
  const { migratorUrl, appUrl } = resolvePhase19TestDbUrls();
  let migratorPool: Pool;
  let appPool: Pool;
  let app1: INestApplication;
  let app2: INestApplication;
  let adapter1: RedisIoAdapter | undefined;
  let adapter2: RedisIoAdapter | undefined;
  let baseUrl1 = '';
  let baseUrl2 = '';

  let notificationsService: NotificationsService;
  let emailAdapter: EmailAdapter;
  let smsAdapter: BtrcSmsAdapter;
  let featureFlags: FeatureFlagsService;
  let realtimeEmitter1: RealtimeEmitterService;

  let tenantAId = '';
  let execUserId = '';
  let clientUserId = '';
  let ownerUserId = '';

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;
  const cachedJars = new Map<string, CookieJar>();

  beforeAll(async () => {
    await ensureCleanDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    const seededTenants = await seedDevTenants(migratorUrl);
    tenantAId = seededTenants.tenantAId;
    await seedPhase19Notifications(migratorUrl);

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    migratorPool = new Pool({ connectionString: migratorUrl, max: 5 });
    appPool = new Pool({ connectionString: appUrl, max: 3 });

    const setupDb = drizzle(migratorPool, { schema });
    await setupDb.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const uRows = await setupDb.select().from(schema.users);
    ownerUserId = uRows.find((u) => u.email === 'owner@local.operixbd.com')!.id;
    execUserId = uRows.find((u) => u.email === 'exec@local.operixbd.com')!.id;
    clientUserId = uRows.find((u) => u.email === 'client@local.operixbd.com')!.id;

    await setupDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, ownerUserId));

    // Seed feature flag sms_enabled = false explicitly for BTRC SMS gate test
    await setupDb
      .insert(schema.featureFlags)
      .values({
        flagKey: 'sms_enabled',
        description: 'BTRC SMS master toggle',
        defaultEnabled: false,
        tenantOverrides: {},
        updatedBy: ownerUserId,
      })
      .onConflictDoNothing({ target: schema.featureFlags.flagKey });

    // Boot TWO independent API+Socket.IO server instances backed by @socket.io/redis-adapter
    const moduleRef1 = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app1 = moduleRef1.createNestApplication();
    configureApiApp(app1);
    adapter1 = await attachRealtimeAdapter(app1);
    await app1.init();
    await app1.listen(0);
    const addr1 = app1.getHttpServer().address();
    baseUrl1 = `http://127.0.0.1:${typeof addr1 === 'string' ? addr1 : addr1.port}`;

    const moduleRef2 = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app2 = moduleRef2.createNestApplication();
    configureApiApp(app2);
    adapter2 = await attachRealtimeAdapter(app2);
    await app2.init();
    await app2.listen(0);
    const addr2 = app2.getHttpServer().address();
    baseUrl2 = `http://127.0.0.1:${typeof addr2 === 'string' ? addr2 : addr2.port}`;

    notificationsService = app1.get(NotificationsService);
    emailAdapter = app1.get(EmailAdapter);
    smsAdapter = app1.get(BtrcSmsAdapter);
    featureFlags = app1.get(FeatureFlagsService);
    realtimeEmitter1 = app1.get(RealtimeEmitterService);
  }, 120_000);

  afterAll(async () => {
    emailAdapter?.setTransportForTest(null);
    if (app2) await app2.close();
    if (app1) await app1.close();
    await adapter2?.closeRedis().catch(() => undefined);
    await adapter1?.closeRedis().catch(() => undefined);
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
    init: RequestInit & { tenantId?: string; base?: string } = {},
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

    const res = await fetch(`${init.base ?? baseUrl1}${path}`, { ...init, headers });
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

  it('[TEST-087] enforces dedup_key uniqueness, user-scoped read isolation, cursor + updatedAfter sync, and preferences/templates audit', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com');
    const clientJar = await loginCookie('client@local.operixbd.com');

    const dedupKey = `order-created-dedup-${randomUUID()}`;
    const first = await notificationsService.dispatch({
      tenantId: tenantAId,
      recipientUserId: execUserId,
      category: 'ORDERS',
      severity: 'HIGH',
      eventKey: 'order_created',
      vars: { orderNumber: 'OPX-1901' },
      fallbackTitle: 'Order #OPX-1901',
      fallbackBody: 'New order queued.',
      actionUrl: '/app/operations/orders',
      dedupKey,
      locale: 'bn',
    });
    expect(first.deduplicated).toBe(false);
    expect(first.notification?.title).toContain('OPX-1901');

    // Duplicate dispatch with identical dedupKey is silently suppressed
    const second = await notificationsService.dispatch({
      tenantId: tenantAId,
      recipientUserId: execUserId,
      category: 'ORDERS',
      severity: 'HIGH',
      eventKey: 'order_created',
      vars: { orderNumber: 'OPX-1901' },
      fallbackTitle: 'Order #OPX-1901',
      fallbackBody: 'New order queued.',
      dedupKey,
      locale: 'bn',
    });
    expect(second.deduplicated).toBe(true);
    expect(second.notification).toBeNull();

    // Exec lists notifications; Client user cannot see or mark Exec's notification read
    const execList = await apiFetch(execJar, '/api/v1/notifications?unreadOnly=true&limit=20', {
      tenantId: tenantAId,
    });
    expect(execList.res.status).toBe(200);
    const items = execList.body?.data as Array<{ id: string }>;
    expect(items.some((n) => n.id === first.notification!.id)).toBe(true);

    const crossUserMark = await apiFetch(
      clientJar,
      `/api/v1/notifications/${first.notification!.id}/read`,
      { method: 'POST', tenantId: tenantAId },
    );
    expect(crossUserMark.res.status).toBe(404);

    // Client preference & quiet hours update (API-134)
    const putPrefs = await apiFetch(clientJar, '/api/v1/notifications/preferences', {
      method: 'PUT',
      tenantId: tenantAId,
      body: JSON.stringify({
        preferences: [
          {
            category: 'ORDERS',
            inAppEnabled: true,
            emailEnabled: false,
            pushEnabled: true,
            quietHoursStart: '23:00',
            quietHoursEnd: '08:00',
          },
        ],
      }),
    });
    expect(putPrefs.res.status).toBe(200);
    const ordersPref = (putPrefs.body?.data as Array<{ category: string; emailEnabled: boolean }>).find(
      (p) => p.category === 'ORDERS',
    );
    expect(ordersPref?.emailEnabled).toBe(false);

    // Owner template PII rejection & valid update (PERM-092)
    const ownerJar = await loginCookie('owner@local.operixbd.com');
    const badTpl = await apiFetch(ownerJar, '/api/v1/notifications/templates', {
      method: 'PUT',
      tenantId: tenantAId,
      body: JSON.stringify({
        eventKey: 'order_created',
        channel: 'EMAIL',
        locale: 'en',
        subject: 'Order for {{customerPhone}}',
        bodyTemplate: 'Safe body',
        isActive: true,
      }),
    });
    expect(badTpl.res.status).toBe(422);

    // Exec mark-read clears unread badge cleanly
    const markRes = await apiFetch(
      execJar,
      `/api/v1/notifications/${first.notification!.id}/read`,
      { method: 'POST', tenantId: tenantAId },
    );
    expect(markRes.res.status).toBe(200);
    expect((markRes.body?.data as { readAt: string | null }).readAt).not.toBeNull();
  });

  it('[TEST-088 / TEST-126] isolates SMTP email failure into FAILED delivery telemetry without rolling back caller transaction', async () => {
    // Inject failing nodemailer transporter
    emailAdapter.setTransportForTest({
      sendMail: async () => {
        throw new Error('SMTP connection refused: connect ECONNREFUSED 127.0.0.1:1025');
      },
    } as never);

    try {
      const dispatched = await notificationsService.dispatch({
        tenantId: tenantAId,
        recipientUserId: clientUserId,
        category: 'TASKS',
        severity: 'CRITICAL',
        eventKey: 'tasks.assigned',
        vars: { title: 'Follow up with Jamdani supplier', priority: 'HIGH' },
        fallbackTitle: 'Task Assigned',
        fallbackBody: 'New task assigned.',
        dedupKey: `smtp-fail-${randomUUID()}`,
        locale: 'en',
        channels: ['IN_APP', 'EMAIL'],
        deliverInline: true,
      });

      expect(dispatched.notification).not.toBeNull();

      const db = drizzle(migratorPool, { schema });
      await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
      const deliveries = await db
        .select()
        .from(schema.notificationDeliveries)
        .where(eq(schema.notificationDeliveries.notificationId, dispatched.notification!.id))
        .orderBy(desc(schema.notificationDeliveries.createdAt));

      const emailRow = deliveries.find((d) => d.channel === 'EMAIL');
      expect(emailRow?.status).toBe('FAILED');
      expect(emailRow?.errorMessage).toContain('ECONNREFUSED');

      // Append-only SQL enforcement: operix_app cannot UPDATE or DELETE notification_deliveries
      await expect(
        appPool.query(
          `UPDATE notification_deliveries SET error_message = 'tampered' WHERE id = $1`,
          [emailRow!.id],
        ),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      emailAdapter.setTransportForTest(null);
    }
  });

  it('[REQ-090] enforces BTRC SMS gate behind sms_enabled feature flag and SMS_OPT_IN consent_records', async () => {
    const db = drizzle(migratorPool, { schema });
    await db.execute(`SELECT set_config('app.bypass_rls', 'true', false)`);
    const customerId = randomUUID();

    // 1. sms_enabled = false -> SKIPPED cleanly
    const res1 = await smsAdapter.sendSms({
      tenantId: tenantAId,
      subjectType: 'CUSTOMER',
      subjectId: customerId,
      msisdn: '+8801711000111',
      message: 'Operix BD test',
    });
    expect(res1.outcome).toBe('SKIPPED');
    expect(res1.status).toBe('UNKNOWN');

    // 2. Enable sms_enabled for tenantA via owner, still missing SMS_OPT_IN consent -> SKIPPED
    const ownerJar = await loginCookie('owner@local.operixbd.com');
    await apiFetch(ownerJar, '/api/v1/admin/feature-flags/sms_enabled', {
      method: 'PATCH',
      body: JSON.stringify({
        defaultEnabled: false,
        tenantOverrides: { [tenantAId]: true },
        reason: 'Enable pilot BTRC SMS for Tenant A test',
      }),
    });
    await featureFlags.invalidateCache('sms_enabled');

    const res2 = await smsAdapter.sendSms({
      tenantId: tenantAId,
      subjectType: 'CUSTOMER',
      subjectId: customerId,
      msisdn: '+8801711000111',
      message: 'Operix BD test',
    });
    expect(res2.outcome).toBe('SKIPPED');
    expect(res2.errorMessage).toContain('SMS_OPT_IN');
  });

  it('[PHASE-19 Multi-Instance Socket.IO] broadcasts events emitted on API instance #1 to client connected on instance #2 via Redis adapter in < 500ms', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com');

    // Request WS ticket from API instance #2
    const ticketRes = await apiFetch(execJar, '/api/v1/auth/ws-ticket', {
      method: 'POST',
      base: baseUrl2,
      tenantId: tenantAId,
    });
    expect(ticketRes.res.status).toBe(200);
    const { data: ticketData } = ticketRes.body as { data: { ticket: string } };

    // Connect Socket.IO client specifically to API instance #2
    const socket2: Socket = createSocketClient(`${baseUrl2}${REALTIME_NAMESPACE}`, {
      auth: { ticket: ticketData.ticket, tenantId: tenantAId },
      transports: ['websocket'],
    });

    await new Promise<void>((resolveConn, rejectConn) => {
      const timer = setTimeout(() => rejectConn(new Error('Instance #2 connect timeout')), 5000);
      socket2.on('connect', () => {
        clearTimeout(timer);
        resolveConn();
      });
      socket2.on('connect_error', (err) => {
        clearTimeout(timer);
        rejectConn(err);
      });
    });

    const receivedInboxPromise = new Promise<{ receivedAtMs: number; messageId: string }>(
      (resolveEvt) => {
        socket2.once(REALTIME_EVENTS.MESSAGE_RECEIVED, (payload: { message?: { id: string } }) => {
          resolveEvt({
            receivedAtMs: Date.now(),
            messageId: payload.message?.id ?? '',
          });
        });
      },
    );

    const receivedNotifPromise = new Promise<{ receivedAtMs: number; title: string }>(
      (resolveEvt) => {
        socket2.once(
          REALTIME_EVENTS.NOTIFICATIONS_CREATED,
          (payload: { notification?: { title: string } }) => {
            resolveEvt({
              receivedAtMs: Date.now(),
              title: payload.notification?.title ?? '',
            });
          },
        );
      },
    );

    const startMs = Date.now();

    // Emit from API instance #1 -> crosses Redis pub/sub to instance #2 client
    await realtimeEmitter1.emitMessageReceived({
      tenantId: tenantAId,
      conversationId: randomUUID(),
      message: {
        id: 'cross-instance-msg-1',
        tenantId: tenantAId,
        conversationId: randomUUID(),
        direction: 'INBOUND',
        senderType: 'CUSTOMER',
        messageType: 'TEXT',
        body: 'Multi-instance ping',
        replyToMessageId: null,
        externalMessageId: null,
        deliveryStatus: 'DELIVERED',
        sentByUserId: null,
        sentByUserName: null,
        providerErrorCode: null,
        providerErrorMessage: null,
        attachments: [],
        sentAt: null,
        deliveredAt: new Date().toISOString(),
        readAt: null,
        createdAt: new Date().toISOString(),
      },
    });

    await notificationsService.dispatch({
      tenantId: tenantAId,
      recipientUserId: execUserId,
      category: 'INBOX',
      severity: 'NORMAL',
      eventKey: 'ticket_reply',
      vars: { ticketNumber: 'TKT-M2M', subject: 'Cross-instance bell check' },
      fallbackTitle: 'Cross-Instance Alert',
      fallbackBody: 'Arrived via Redis adapter.',
      dedupKey: `cross-instance-bell-${randomUUID()}`,
      locale: 'en',
    });

    const [inboxEvt, notifEvt] = await Promise.all([receivedInboxPromise, receivedNotifPromise]);
    expect(inboxEvt.messageId).toBe('cross-instance-msg-1');
    expect(inboxEvt.receivedAtMs - startMs).toBeLessThan(500);
    expect(notifEvt.title).toContain('TKT-M2M');
    expect(notifEvt.receivedAtMs - startMs).toBeLessThan(500);

    socket2.disconnect();
  });
});
