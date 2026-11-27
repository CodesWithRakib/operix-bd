import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN, HEADER_TENANT_ID, WIDGET_MESSAGE_RATE_LIMIT_MAX } from '@operix/config';
import { WIDGET_NAMESPACE, WIDGET_REALTIME_EVENTS } from '@operix/contracts';
import { eq } from 'drizzle-orm';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { io as createSocketClient } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import {
  chatWidgetVisitors,
  messages,
} from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { DEV_DEFAULT_WIDGET_KEY, seedPhase08Widget } from '../../core/database/seeds/phase08-widget.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { WidgetAdapter } from '../../integrations/messaging/widget.adapter.js';
import { attachRealtimeAdapter, type RedisIoAdapter } from '../../realtime/redis-io.adapter.js';

function resolvePhase08TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase08_test';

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

describe('Phase 08 Website Live Chat Gateway, Origin Allowlist, Rate Limit & Bidirectional Chat (TEST-018)', () => {
  const { migratorUrl, appUrl } = resolvePhase08TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let redisAdapter: RedisIoAdapter | null = null;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let widgetAdapter: WidgetAdapter;

  let tenantAId = '';
  let tenantBId = '';
  let execUserId = '';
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

    const authSeed = await seedDevAuthUsers(migratorUrl);
    execUserId = authSeed.execUserId;
    await seedPhase05Customers(migratorUrl);
    await seedPhase06Inbox(migratorUrl);
    await seedPhase08Widget(migratorUrl);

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
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();

    tenantDb = app.get(TenantDbService);
    widgetAdapter = app.get(WidgetAdapter);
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

  it('passes verify-rls.sql with 0 violations across all 52 tables including chat_widget_configs & chat_widget_visitors', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const res = await migratorPool.query(verifySql);
    expect(res.rows).toHaveLength(0);
  });

  it('enforces Origin allowlist (403 on evil origin), explicit visitor consent, and encrypted PII storage', async () => {
    // Disallowed Origin -> 403 on /widget/config & /widget/session
    const evilConfigRes = await fetch(
      `${baseUrl}/api/v1/widget/config?widgetKey=${DEV_DEFAULT_WIDGET_KEY}`,
      { headers: { origin: 'https://evil.com' } },
    );
    expect(evilConfigRes.status).toBe(403);

    const evilSessionRes = await fetch(`${baseUrl}/api/v1/widget/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.com' },
      body: JSON.stringify({ widgetKey: DEV_DEFAULT_WIDGET_KEY, consentGiven: true }),
    });
    expect(evilSessionRes.status).toBe(403);

    // Allowed Origin without consent -> 422 VALIDATION_ERROR
    const noConsentRes = await fetch(`${baseUrl}/api/v1/widget/session`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://shop.dhakastyle.example.com',
      },
      body: JSON.stringify({ widgetKey: DEV_DEFAULT_WIDGET_KEY, consentGiven: false }),
    });
    expect(noConsentRes.status).toBe(422);

    // Valid allowed origin & consent -> 200 without internal secrets
    const okCfg = await fetch(
      `${baseUrl}/api/v1/widget/config?widgetKey=${DEV_DEFAULT_WIDGET_KEY}`,
      { headers: { origin: 'https://shop.dhakastyle.example.com' } },
    );
    expect(okCfg.status).toBe(200);
    const cfgBody = (await okCfg.json()) as {
      data: { widgetKey: string; isEnabled: boolean; brandColor: string; tenantId?: string };
    };
    expect(cfgBody.data.widgetKey).toBe(DEV_DEFAULT_WIDGET_KEY);
    expect(cfgBody.data.isEnabled).toBe(true);
    expect(cfgBody.data.tenantId).toBeUndefined();
  });

  it('executes full bidirectional live chat E2E, isolates cross-tenant access (403), strips internal notes, and enforces 20 msg/min rate limit (429)', async () => {
    const allowedOrigin = 'https://shop.dhakastyle.example.com';
    const sessionRes = await fetch(`${baseUrl}/api/v1/widget/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: allowedOrigin },
      body: JSON.stringify({
        widgetKey: DEV_DEFAULT_WIDGET_KEY,
        displayName: 'Nadia Karim',
        phone: '01712345678',
        consentGiven: true,
      }),
    });
    expect(sessionRes.status).toBe(200);
    const { data: sessionData } = (await sessionRes.json()) as {
      data: { visitorJwt: string; visitorTokenId: string; conversationId: string | null };
    };
    expect(sessionData.visitorJwt).toBeTruthy();

    // Verify phone stored encrypted in DB
    const [visRow] = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(chatWidgetVisitors)
        .where(eq(chatWidgetVisitors.visitorTokenId, sessionData.visitorTokenId)),
    );
    expect(visRow?.consentGiven).toBe(true);
    expect(visRow?.phoneEncrypted?.startsWith('v1:')).toBe(true);

    // Cross-tenant / foreign conversation rejection (403)
    const crossTenantGet = await fetch(
      `${baseUrl}/api/v1/widget/messages?conversationId=${randomUUID()}`,
      {
        headers: {
          authorization: `Bearer ${sessionData.visitorJwt}`,
          [HEADER_TENANT_ID]: tenantBId,
        },
      },
    );
    expect(crossTenantGet.status).toBe(403);

    // Visitor sends Bangla inquiry (first message creates Inbox conversation & refreshes JWT)
    const tempId = `tmp-${randomUUID()}`;
    const sendRes1 = await fetch(`${baseUrl}/api/v1/widget/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: allowedOrigin,
        authorization: `Bearer ${sessionData.visitorJwt}`,
      },
      body: JSON.stringify({
        tempId,
        text: 'ভাইয়া এই শাড়িটার দাম কত এবং ডেলিভারি চার্জ কত?',
      }),
    });
    expect(sendRes1.status).toBe(201);
    const { data: sendBody1 } = (await sendRes1.json()) as {
      data: {
        message: { id: string; body: string; deliveryStatus: string };
        conversationId: string;
        refreshedVisitorJwt: string | null;
      };
    };
    expect(sendBody1.conversationId).toBeTruthy();
    expect(sendBody1.refreshedVisitorJwt).toBeTruthy();
    const visitorJwtWithConvo = sendBody1.refreshedVisitorJwt!;

    // Replaying identical tempId deduplicates cleanly without inserting duplicate message row
    const replayRes = await fetch(`${baseUrl}/api/v1/widget/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: allowedOrigin,
        authorization: `Bearer ${visitorJwtWithConvo}`,
      },
      body: JSON.stringify({
        tempId,
        text: 'ভাইয়া এই শাড়িটার দাম কত এবং ডেলিভারি চার্জ কত?',
      }),
    });
    expect(replayRes.status).toBe(201);
    const replayJson = (await replayRes.json()) as { data: { message: { id: string } } };
    expect(replayJson.data.message.id).toBe(sendBody1.message.id);

    // Connect live Socket.IO visitor client to /widget namespace
    const visitorSocket = createSocketClient(`${baseUrl}${WIDGET_NAMESPACE}`, {
      auth: { visitorJwt: visitorJwtWithConvo },
      transports: ['websocket'],
    });
    await new Promise<void>((resolveConn, rejectConn) => {
      const timer = setTimeout(() => rejectConn(new Error('Visitor socket connect timeout')), 4000);
      visitorSocket.on('connect', () => {
        clearTimeout(timer);
        resolveConn();
      });
      visitorSocket.on('connect_error', (err) => {
        clearTimeout(timer);
        rejectConn(err);
      });
    });

    // Visitor cannot join foreign conversation room
    const foreignAck = await visitorSocket.emitWithAck(WIDGET_REALTIME_EVENTS.JOIN_THREAD, {
      conversationId: randomUUID(),
    });
    expect(foreignAck).toEqual({ joined: false, reason: 'TENANT_OR_THREAD_FORBIDDEN' });

    const ownAck = await visitorSocket.emitWithAck(WIDGET_REALTIME_EVENTS.JOIN_THREAD, {
      conversationId: sendBody1.conversationId,
    });
    expect(ownAck).toEqual({ joined: true });

    const widgetLivePromise = new Promise<{
      conversationId: string;
      message: { id: string; body: string; senderType: string };
    }>((resolveEvt) => {
      visitorSocket.once(WIDGET_REALTIME_EVENTS.MESSAGE_RECEIVED, (payload) => resolveEvt(payload));
    });

    // Operations manager sees new unassigned visitor thread, assigns to executive, and executive inspects & replies
    const opsJar = await loginCookie('ops@local.operixbd.com', 'OperixDev#2026');
    const assignRes = await fetch(
      `${baseUrl}/api/v1/conversations/${sendBody1.conversationId}/assign`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(opsJar),
          'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({ assignedUserId: execUserId, reason: 'Live chat routing' }),
      },
    );
    expect(assignRes.status).toBe(201);

    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');
    const inboxThreadRes = await fetch(
      `${baseUrl}/api/v1/conversations/${sendBody1.conversationId}/messages`,
      {
        headers: {
          cookie: toCookieHeader(execJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(inboxThreadRes.status).toBe(200);
    const inboxMsgs = (await inboxThreadRes.json()) as { data: Array<{ body: string }> };
    expect(inboxMsgs.data.some((m) => m.body.includes('শাড়িটার দাম কত'))).toBe(true);

    // Create private staff internal note -> must never leak to GET /widget/messages
    const secretNoteBody = 'INTERNAL VIP RISK NOTE — DO NOT SHOW VISITOR';
    const noteRes = await fetch(
      `${baseUrl}/api/v1/conversations/${sendBody1.conversationId}/notes`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({ body: secretNoteBody }),
      },
    );
    expect(noteRes.status).toBe(201);

    const agentReplyRes = await fetch(
      `${baseUrl}/api/v1/conversations/${sendBody1.conversationId}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
          'idempotency-key': `idem-agent-widget-reply-${randomUUID()}`,
        },
        body: JSON.stringify({
          type: 'TEXT',
          text: 'জ্বি আপু, দাম ২,৪৫০ টাকা এবং ঢাকার ভেতরে ডেলিভারি চার্জ ৭০ টাকা।',
        }),
      },
    );
    expect(agentReplyRes.status).toBe(201);
    const { data: queuedAgentMsg } = (await agentReplyRes.json()) as {
      data: { id: string; body: string };
    };

    // WidgetAdapter dispatches reply live to /widget room & marks SENT
    const dispatchRes = await widgetAdapter.dispatchToConversation(
      {
        tenantId: tenantAId,
        channelConnectionId: randomUUID(),
        channel: 'WEBSITE_CHAT',
        externalAccountId: `widget_${tenantAId}`,
        externalThreadId: sessionData.visitorTokenId,
        messageId: queuedAgentMsg.id,
        messageType: 'TEXT',
        body: queuedAgentMsg.body,
        attachments: [],
      },
      sendBody1.conversationId,
    );
    expect(dispatchRes.deliveryStatus).toBe('SENT');

    const liveEvent = await widgetLivePromise;
    expect(liveEvent.message.id).toBe(queuedAgentMsg.id);
    expect(liveEvent.message.senderType).toBe('AGENT');
    expect(liveEvent.message.body).toContain('২,৪৫০ টাকা');

    // GET /widget/messages sees visitor + agent reply, never leaks internal note
    await tenantDb.withSystemBypass((tx) =>
      tx
        .update(messages)
        .set({ deliveryStatus: 'SENT', externalMessageId: dispatchRes.externalMessageId })
        .where(eq(messages.id, queuedAgentMsg.id)),
    );
    const visitorMsgsRes = await fetch(`${baseUrl}/api/v1/widget/messages`, {
      headers: { authorization: `Bearer ${visitorJwtWithConvo}` },
    });
    expect(visitorMsgsRes.status).toBe(200);
    const visitorMsgsText = await visitorMsgsRes.text();
    expect(visitorMsgsText).toContain('২,৪৫০ টাকা');
    expect(visitorMsgsText).not.toContain(secretNoteBody);

    visitorSocket.disconnect();

    // Enforce Redis 20 messages / min sliding rate limit (we already sent 2 distinct sends above -> send remaining up to 21)
    let hitRateLimit = false;
    for (let i = 0; i < WIDGET_MESSAGE_RATE_LIMIT_MAX + 2; i++) {
      const r = await fetch(`${baseUrl}/api/v1/widget/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: allowedOrigin,
          authorization: `Bearer ${visitorJwtWithConvo}`,
        },
        body: JSON.stringify({
          tempId: `rl-${i}-${randomUUID()}`,
          text: `Rate check msg ${i}`,
        }),
      });
      if (r.status === 429) {
        hitRateLimit = true;
        const err = (await r.json()) as { error: { code: string } };
        expect(err.error.code).toBe('RATE_LIMITED');
        break;
      }
    }
    expect(hitRateLimit).toBe(true);
  });

  it('updates tenant widget origins & theme via PUT /portal/widget-config (API-050) and supports wildcard HTTPS subdomains', async () => {
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');

    // Non-HTTPS non-localhost origin rejected (422 VALIDATION_ERROR)
    const badPut = await fetch(`${baseUrl}/api/v1/portal/widget-config`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
      },
      body: JSON.stringify({
        allowedOrigins: ['http://insecure.store.com'],
        brandColor: '#16A34A',
        welcomeMessageBn: 'স্বাগতম',
        welcomeMessageEn: 'Welcome',
        isEnabled: true,
      }),
    });
    expect(badPut.status).toBe(422);

    const okPut = await fetch(`${baseUrl}/api/v1/portal/widget-config`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        [HEADER_TENANT_ID]: tenantAId,
      },
      body: JSON.stringify({
        allowedOrigins: ['https://*.dhakastyle.bd', 'https://shop.dhakastyle.example.com'],
        brandColor: '#16A34A',
        welcomeMessageBn: 'লাইভ সাপোর্টে স্বাগতম',
        welcomeMessageEn: 'Welcome to Live Support',
        isEnabled: true,
      }),
    });
    expect(okPut.status).toBe(200);
    const { data: cfg } = (await okPut.json()) as {
      data: { brandColor: string; embedScript: string; widgetKey: string };
    };
    expect(cfg.brandColor).toBe('#16A34A');
    expect(cfg.embedScript).toContain(cfg.widgetKey);

    // Wildcard subdomain allowed -> 200; suffix spoof rejected -> 403
    const subOk = await fetch(`${baseUrl}/api/v1/widget/config?widgetKey=${cfg.widgetKey}`, {
      headers: { origin: 'https://checkout.dhakastyle.bd' },
    });
    expect(subOk.status).toBe(200);

    const spoofReject = await fetch(`${baseUrl}/api/v1/widget/config?widgetKey=${cfg.widgetKey}`, {
      headers: { origin: 'https://evil-dhakastyle.bd' },
    });
    expect(spoofReject.status).toBe(403);
  });
});
