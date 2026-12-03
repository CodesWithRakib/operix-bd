import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN } from '@operix/config';
import { normalizeMetaWebhookPayload } from '@operix/contracts';
import { and, eq } from 'drizzle-orm';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import {
  channelConnections,
  channelCredentials,
  conversations,
  messages,
  outboxEvents,
  securityEvents,
  webhookEvents,
} from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { attachRealtimeAdapter, type RedisIoAdapter } from '../../realtime/redis-io.adapter.js';
import { MessagingPolicyService } from '../inbox/messaging-policy.service.js';
import { WebhooksService } from './webhooks.service.js';

const DEV_APP_SECRET = 'dev-meta-app-secret-replace-in-prod-01';
const DEV_VERIFY_TOKEN = 'operix-meta-verify-dev';

function resolvePhase07TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase07_test';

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

function signMetaPayload(rawBody: string, secret = DEV_APP_SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex')}`;
}

describe('Phase 07 Messaging Channels, OAuth State, Webhook HMAC/Dedup & Policy Integration (TEST-015)', () => {
  const { migratorUrl, appUrl } = resolvePhase07TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let redisAdapter: RedisIoAdapter | null = null;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let webhooksService: WebhooksService;
  let policyService: MessagingPolicyService;

  let tenantAId = '';
  let tenantBId = '';
  let fbConvoId = '';
  let waConvoId = '';

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  // This suite exercises sandbox mode, so real Meta credentials from local env files are blanked.
  const META_ENV_KEYS = ['META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'] as const;
  const prevMetaEnv = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const key of META_ENV_KEYS) {
      prevMetaEnv.set(key, process.env[key]);
      process.env[key] = '';
    }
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
    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    fbConvoId = inboxSeed.conversationIds[0]!;
    waConvoId = inboxSeed.conversationIds[1]!;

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

    tenantDb = app.get(TenantDbService);
    webhooksService = app.get(WebhooksService);
    policyService = app.get(MessagingPolicyService);
  }, 35000);

  afterAll(async () => {
    await app?.close();
    await redisAdapter?.closeRedis();
    await migratorPool?.end();

    for (const [key, value] of prevMetaEnv) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else Reflect.set(process.env, key, value);
    }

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

  it('passes verify-rls.sql across all tables including channel_credentials and webhook_events', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const res = await migratorPool.query(verifySql);
    expect(res.rows).toHaveLength(0);
  });

  it('verifies Meta webhook subscription challenge (API-045) and blocks tampered HMAC signatures with security alert', async () => {
    const okVerify = await fetch(
      `${baseUrl}/api/v1/webhooks/meta/verify?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(DEV_VERIFY_TOKEN)}&hub.challenge=OPX_CHALLENGE_42`,
    );
    expect(okVerify.status).toBe(200);
    expect(await okVerify.text()).toBe('OPX_CHALLENGE_42');

    // Meta uses the events URL for the handshake as well.
    const eventsVerify = await fetch(
      `${baseUrl}/api/v1/webhooks/meta/events?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(DEV_VERIFY_TOKEN)}&hub.challenge=OPX_CHALLENGE_43`,
    );
    expect(eventsVerify.status).toBe(200);
    expect(await eventsVerify.text()).toBe('OPX_CHALLENGE_43');

    const badVerify = await fetch(
      `${baseUrl}/api/v1/webhooks/meta/verify?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=OPX_CHALLENGE_42`,
    );
    expect(badVerify.status).toBe(403);

    const payload = JSON.stringify({
      object: 'page',
      entry: [{ id: 'fb_page_dhaka_loom_001', messaging: [] }],
    });

    const badSigRes = await fetch(`${baseUrl}/api/v1/webhooks/meta/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      },
      body: payload,
    });
    expect(badSigRes.status).toBe(403);

    const secRows = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.eventType, 'WEBHOOK_SIGNATURE_INVALID')),
    );
    expect(secRows.length).toBeGreaterThanOrEqual(1);
  });

  it('handles OAuth state single-use callback, AES-GCM credential encryption, cross-tenant conflict (409), zero token leakage, and disconnect (API-041..044)', async () => {
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');
    const opsJar = await loginCookie('ops@local.operixbd.com', 'OperixDev#2026');
    const ownerJar = await loginCookie('owner@local.operixbd.com', 'OperixDev#2026');

    // OPERATIONS_MANAGER has channels.read only -> connect rejected with 403
    const opsForbiddenConnect = await fetch(`${baseUrl}/api/v1/channels/META_INSTAGRAM/connect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-ig-ops-deny-${randomUUID()}`,
      },
      body: JSON.stringify({}),
    });
    expect(opsForbiddenConnect.status).toBe(403);

    const startRes = await fetch(`${baseUrl}/api/v1/channels/META_INSTAGRAM/connect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-ig-connect-${randomUUID()}`,
      },
      body: JSON.stringify({}),
    });
    expect(startRes.status).toBe(200);
    const { data: startData } = (await startRes.json()) as {
      data: { mode: string; state: string; authUrl: string; sandboxMode: boolean };
    };
    expect(startData.mode).toBe('OAUTH_REDIRECT');
    expect(startData.state).toBeTruthy();

    const callbackUrl = new URL(
      `${baseUrl}/api/v1/channels/META_INSTAGRAM/callback`,
    );
    callbackUrl.searchParams.set('code', 'sandbox_code_ig_01');
    callbackUrl.searchParams.set('state', startData.state);
    callbackUrl.searchParams.set('externalAccountId', 'ig_biz_dhaka_901');
    callbackUrl.searchParams.set('displayName', 'Dhaka Loom IG');
    callbackUrl.searchParams.set('format', 'json');

    const cbRes1 = await fetch(callbackUrl.toString());
    expect(cbRes1.status).toBe(200);
    const { data: igConn } = (await cbRes1.json()) as {
      data: { id: string; channel: string; externalAccountId: string; status: string; hasStoredCredentials: boolean };
    };
    expect(igConn.channel).toBe('INSTAGRAM');
    expect(igConn.externalAccountId).toBe('ig_biz_dhaka_901');
    expect(igConn.status).toBe('ACTIVE');
    expect(igConn.hasStoredCredentials).toBe(true);

    // Replaying single-use Redis state nonce must return 403
    const cbRes2 = await fetch(callbackUrl.toString());
    expect(cbRes2.status).toBe(403);

    // Cross-tenant conflict attempting to claim ig_biz_dhaka_901 in Tenant B -> 409 DUPLICATE_RESOURCE
    const conflictRes = await fetch(`${baseUrl}/api/v1/channels/META_INSTAGRAM/connect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(ownerJar),
        'x-csrf-token': ownerJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantBId,
        'idempotency-key': `idem-ig-conflict-${randomUUID()}`,
      },
      body: JSON.stringify({
        externalAccountId: 'ig_biz_dhaka_901',
        displayName: 'Hijacked IG',
      }),
    });
    expect(conflictRes.status).toBe(409);

    // DB stored ciphertext must be AES-GCM v1 envelope, never plaintext
    const storedCredRows = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(channelCredentials)
        .where(eq(channelCredentials.tenantId, tenantAId)),
    );
    expect(storedCredRows.length).toBeGreaterThanOrEqual(1);
    const igCred = storedCredRows.find((c) => c.provider === 'META_INSTAGRAM')!;
    expect(igCred.encryptedTokenPayload.startsWith('v1:')).toBe(true);
    expect(igCred.encryptedTokenPayload).not.toContain('sandbox_oauth_');

    // GET /api/v1/channels never leaks secrets or ciphertext (channels.read allowed for ops)
    const listRes = await fetch(`${baseUrl}/api/v1/channels`, {
      headers: {
        cookie: toCookieHeader(opsJar),
        'x-tenant-id': tenantAId,
      },
    });
    expect(listRes.status).toBe(200);
    const rawListText = await listRes.text();
    expect(rawListText).not.toContain('encryptedTokenPayload');
    expect(rawListText).not.toContain('sandbox_oauth_');
    expect(rawListText).not.toContain('v1:');

    // Disconnect destroys encrypted credential row & blocks future sends
    const discRes = await fetch(`${baseUrl}/api/v1/channels/${igConn.id}/disconnect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
      },
      body: JSON.stringify({ reason: 'End-of-test revocation' }),
    });
    expect(discRes.status).toBe(200);

    const remainingCred = await tenantDb.withSystemBypass((tx) =>
      tx.select().from(channelCredentials).where(eq(channelCredentials.id, igCred.id)),
    );
    expect(remainingCred).toHaveLength(0);

    const [updatedConn] = await tenantDb.withSystemBypass((tx) =>
      tx
        .select({ status: channelConnections.status, credentialId: channelConnections.credentialId })
        .from(channelConnections)
        .where(eq(channelConnections.id, igConn.id)),
    );
    expect(updatedConn?.status).toBe('DISCONNECTED');
    expect(updatedConn?.credentialId).toBeNull();
  });

  it('deduplicates 3x identical signed webhooks to 1 row, ingests inbound + status receipt, and enforces RBAC on /platform/webhooks', async () => {
    const extMsgId = `mid.ig_inbound_${randomUUID().slice(0, 8)}`;
    const inboundPayload = {
      object: 'instagram',
      entry: [
        {
          id: 'ig_webhook_acct_700',
          time: Date.now(),
          messaging: [
            {
              sender: { id: 'ig_buyer_dhaka_1' },
              recipient: { id: 'ig_webhook_acct_700' },
              timestamp: Date.now(),
              message: { mid: extMsgId, text: 'Ei saree ta koto taka?' },
            },
          ],
        },
      ],
    };

    const webhookClientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');
    const connRes = await fetch(`${baseUrl}/api/v1/channels/META_INSTAGRAM/connect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(webhookClientJar),
        'x-csrf-token': webhookClientJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-ig-700-${randomUUID()}`,
      },
      body: JSON.stringify({
        externalAccountId: 'ig_webhook_acct_700',
        displayName: 'IG Webhook Account',
      }),
    });
    expect(connRes.status).toBe(200);

    const rawBody = JSON.stringify(inboundPayload);
    const sig = signMetaPayload(rawBody);

    // Send 3x identical webhook deliveries
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${baseUrl}/api/v1/webhooks/instagram/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
        body: rawBody,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { acceptedCount: number; deduplicatedCount: number } };
      if (i === 0) {
        expect(body.data.acceptedCount).toBe(1);
        expect(body.data.deduplicatedCount).toBe(0);
      } else {
        expect(body.data.acceptedCount).toBe(0);
        expect(body.data.deduplicatedCount).toBe(1);
      }
    }

    const evtRows = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(webhookEvents)
        .where(eq(webhookEvents.externalEventId, `meta_msg:${extMsgId}`)),
    );
    expect(evtRows).toHaveLength(1);
    const evtRow = evtRows[0]!;

    const outboxRows = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.aggregateType, 'webhook_event'),
            eq(outboxEvents.aggregateId, evtRow.id),
          ),
        ),
    );
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]!.queueName).toBe('webhook-ingestion');

    const extracted = normalizeMetaWebhookPayload(inboundPayload, 'instagram');
    await webhooksService.processNormalizedWebhookItem(evtRow.id, extracted[0]!);

    const [processedEvt] = await tenantDb.withSystemBypass((tx) =>
      tx.select().from(webhookEvents).where(eq(webhookEvents.id, evtRow.id)),
    );
    expect(processedEvt?.status).toBe('PROCESSED');

    const inboundMsgs = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(messages)
        .where(and(eq(messages.tenantId, tenantAId), eq(messages.externalMessageId, extMsgId))),
    );
    expect(inboundMsgs).toHaveLength(1);

    // Delivery receipt webhook transition SENT -> DELIVERED
    const trackedOutMsgId = randomUUID();
    const trackedExtId = `mid.track_${randomUUID().slice(0, 8)}`;
    await tenantDb.withSystemBypass((tx) =>
      tx.insert(messages).values({
        id: trackedOutMsgId,
        tenantId: tenantAId,
        conversationId: fbConvoId,
        externalMessageId: trackedExtId,
        direction: 'OUTBOUND',
        senderType: 'AGENT',
        messageType: 'TEXT',
        body: 'Status tracked outbound reply',
        deliveryStatus: 'SENT',
        sentAt: new Date(),
      }),
    );

    const delivPayload = {
      object: 'page',
      entry: [
        {
          id: 'fb_page_dhaka_loom_001',
          messaging: [
            {
              sender: { id: 'psid_deliv_buyer' },
              recipient: { id: 'fb_page_dhaka_loom_001' },
              delivery: { mids: [trackedExtId], watermark: Date.now() },
            },
          ],
        },
      ],
    };
    const delivRaw = JSON.stringify(delivPayload);
    const delivRes = await fetch(`${baseUrl}/api/v1/webhooks/messenger/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signMetaPayload(delivRaw),
      },
      body: delivRaw,
    });
    expect(delivRes.status).toBe(200);
    const delivJson = (await delivRes.json()) as { data: { webhookEventIds: string[] } };
    const delivItem = normalizeMetaWebhookPayload(delivPayload, 'messenger')[0]!;
    await webhooksService.processNormalizedWebhookItem(delivJson.data.webhookEventIds[0]!, delivItem);

    const [updatedMsg] = await tenantDb.withSystemBypass((tx) =>
      tx.select().from(messages).where(eq(messages.id, trackedOutMsgId)),
    );
    expect(updatedMsg?.deliveryStatus).toBe('DELIVERED');
    expect(updatedMsg?.deliveredAt).not.toBeNull();

    // Platform webhook inspector RBAC: owner 200, client 403
    const ownerJar = await loginCookie('owner@local.operixbd.com', 'OperixDev#2026');
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');

    const adminWebhooksRes = await fetch(`${baseUrl}/api/v1/platform/webhooks?limit=10`, {
      headers: { cookie: toCookieHeader(ownerJar) },
    });
    expect(adminWebhooksRes.status).toBe(200);
    const adminBody = (await adminWebhooksRes.json()) as { data: unknown[] };
    expect(adminBody.data.length).toBeGreaterThanOrEqual(2);

    const clientForbiddenRes = await fetch(`${baseUrl}/api/v1/platform/webhooks`, {
      headers: { cookie: toCookieHeader(clientJar), 'x-tenant-id': tenantAId },
    });
    expect(clientForbiddenRes.status).toBe(403);
  });

  it('enforces 24h Meta window, blocks automated HUMAN_AGENT, allows WhatsApp templates outside 24h, and blocks disconnected channel sends', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');
    const opsJar = await loginCookie('ops@local.operixbd.com', 'OperixDev#2026');

    // Age FB & WA conversations past 24h
    const staleDate = new Date(Date.now() - 26 * 3600 * 1000);
    await tenantDb.withSystemBypass(async (tx) => {
      await tx
        .update(conversations)
        .set({ lastCustomerMessageAt: staleDate })
        .where(eq(conversations.id, fbConvoId));
      await tx
        .update(conversations)
        .set({ lastCustomerMessageAt: staleDate })
        .where(eq(conversations.id, waConvoId));
    });

    // Normal FB reply > 24h -> 422 PROVIDER_POLICY_REJECTED
    const blockedFb = await fetch(`${baseUrl}/api/v1/conversations/${fbConvoId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-26h-fb-${randomUUID()}`,
      },
      body: JSON.stringify({ type: 'TEXT', text: 'Outside 24h window reply' }),
    });
    expect(blockedFb.status).toBe(422);

    // Automated HUMAN_AGENT policy check returns false
    const autoCheck = policyService.evaluate({
      channel: 'MESSENGER',
      connectionStatus: 'ACTIVE',
      messageType: 'TEXT',
      lastCustomerMessageAt: staleDate,
      useHumanAgentTag: true,
      isAutomatedSender: true,
    });
    expect(autoCheck.allowed).toBe(false);

    // Human agent with useHumanAgentTag within 7 days succeeds (201)
    const humanFb = await fetch(`${baseUrl}/api/v1/conversations/${fbConvoId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-human-tag-${randomUUID()}`,
      },
      body: JSON.stringify({
        type: 'TEXT',
        text: 'Manual follow-up from support agent',
        useHumanAgentTag: true,
      }),
    });
    expect(humanFb.status).toBe(201);

    // WhatsApp template outside 24h succeeds (201) — waConvoId is unassigned so opsManager (tenant-wide reply perm) sends
    const waTemplateRes = await fetch(`${baseUrl}/api/v1/conversations/${waConvoId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-wa-tpl-${randomUUID()}`,
      },
      body: JSON.stringify({
        type: 'TEMPLATE',
        templateName: 'order_dispatched_bn',
        templateVars: { '1': 'OPX-2026-1001' },
      }),
    });
    expect(waTemplateRes.status).toBe(201);

    // Mark FB channel EXPIRED -> composer send blocked with 422 CHANNEL_NOT_CONNECTED
    const [fbConvoRow] = await tenantDb.withSystemBypass((tx) =>
      tx
        .select({ channelConnectionId: conversations.channelConnectionId })
        .from(conversations)
        .where(eq(conversations.id, fbConvoId)),
    );
    await tenantDb.withSystemBypass((tx) =>
      tx
        .update(channelConnections)
        .set({ status: 'EXPIRED', lastError: 'Meta OAuth Error 190 expired' })
        .where(eq(channelConnections.id, fbConvoRow!.channelConnectionId)),
    );

    const expiredSend = await fetch(`${baseUrl}/api/v1/conversations/${fbConvoId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
        'idempotency-key': `idem-expired-fb-${randomUUID()}`,
      },
      body: JSON.stringify({
        type: 'TEXT',
        text: 'Should fail while channel is EXPIRED',
        useHumanAgentTag: true,
      }),
    });
    expect(expiredSend.status).toBe(422);
    const expiredErr = (await expiredSend.json()) as { error: { code: string } };
    expect(expiredErr.error.code).toBe('CHANNEL_NOT_CONNECTED');
  });
});
