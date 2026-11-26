import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN } from '@operix/config';
import { REALTIME_EVENTS, REALTIME_NAMESPACE } from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { and, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import {
  channelConnections,
  conversations,
  customers,
  messages,
  outboxEvents,
} from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedPhase05Customers } from '../../core/database/seeds/phase05-customers.seed.js';
import { seedPhase06Inbox } from '../../core/database/seeds/phase06-inbox.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { attachRealtimeAdapter, type RedisIoAdapter } from '../../realtime/redis-io.adapter.js';
import { MessagesService } from './messages.service.js';

const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

function resolvePhase06TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase06_test';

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

describe('Phase 06 Unified Inbox, Realtime Socket.IO, Storage & Outbox Integration (TEST-016)', () => {
  const { migratorUrl, appUrl } = resolvePhase06TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let redisAdapter: RedisIoAdapter | null = null;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let messagesService: MessagesService;

  let tenantAId = '';
  let tenantBId = '';
  let assignedConvo1Id = '';
  let unassignedWaConvo2Id = '';
  let tenantBConvoId = '';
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
    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    assignedConvo1Id = inboxSeed.conversationIds[0]!;
    unassignedWaConvo2Id = inboxSeed.conversationIds[1]!;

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
    messagesService = app.get(MessagesService);

    // Seed an isolated Tenant B conversation for cross-tenant tests
    tenantBConvoId = await tenantDb.withSystemBypass(async (tx) => {
      const [custB] = await tx
        .insert(customers)
        .values({
          tenantId: tenantBId,
          displayName: 'Chattogram Tea Buyer',
        })
        .returning({ id: customers.id });

      const [connB] = await tx
        .select({ id: channelConnections.id })
        .from(channelConnections)
        .where(eq(channelConnections.tenantId, tenantBId))
        .limit(1);

      const [convoB] = await tx
        .insert(conversations)
        .values({
          tenantId: tenantBId,
          channelConnectionId: connB!.id,
          customerId: custB!.id,
          externalThreadId: 'psid_ctg_buyer_01',
          status: 'OPEN',
          unreadCount: 1,
          lastCustomerMessageAt: new Date(),
        })
        .returning({ id: conversations.id });

      return convoB!.id;
    });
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

  async function loginCookie(email: string, password: string): Promise<CookieJar> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    return mergeCookies({}, res);
  }

  it('passes verify-rls.sql across all tables including all 8 Phase 06 tables', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const res = await migratorPool.query(verifySql);
    expect(res.rows).toHaveLength(0);
  });

  it('strictly blocks client roles from /notes (403) and never leaks internal notes in /messages (TEST-016)', async () => {
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');

    const notesRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/notes`,
      {
        headers: {
          cookie: toCookieHeader(clientJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(notesRes.status).toBe(403);
    const notesErr = (await notesRes.json()) as { error: { code: string } };
    expect(notesErr.error.code).toBe('PERMISSION_DENIED');

    const createNoteRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/notes`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(clientJar),
          'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({ body: 'Attempted client note' }),
      },
    );
    expect(createNoteRes.status).toBe(403);

    const msgsRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages`,
      {
        headers: {
          cookie: toCookieHeader(clientJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(msgsRes.status).toBe(200);
    const msgsBody = (await msgsRes.json()) as { data: Array<{ body: string | null }> };
    expect(msgsBody.data.length).toBeGreaterThanOrEqual(3);
    const combinedText = msgsBody.data.map((m) => m.body ?? '').join('\n');
    expect(combinedText).not.toContain('Internal Note: Repeat Banani buyer');
  });

  it('enforces ASSIGNED scope and cross-tenant isolation in REST & Socket.IO gateway (TEST-016)', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // ASSIGNED Ops Exec cannot view unassigned queue rows
    const unassignedRes = await fetch(
      `${baseUrl}/api/v1/conversations?queue=unassigned`,
      {
        headers: {
          cookie: toCookieHeader(execJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(unassignedRes.status).toBe(200);
    const unassignedBody = (await unassignedRes.json()) as { data: unknown[] };
    expect(unassignedBody.data).toHaveLength(0);

    // ASSIGNED Ops Exec cannot send or assign unassigned conversation
    const sendUnassignedRes = await fetch(
      `${baseUrl}/api/v1/conversations/${unassignedWaConvo2Id}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
          'idempotency-key': 'idem-unassigned-block-01',
        },
        body: JSON.stringify({ type: 'TEXT', text: 'Unauthorized reply' }),
      },
    );
    expect(sendUnassignedRes.status).toBe(403);

    const assignRes = await fetch(
      `${baseUrl}/api/v1/conversations/${unassignedWaConvo2Id}/assign`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({ assignedUserId: execUserId }),
      },
    );
    expect(assignRes.status).toBe(403);

    // Cross-tenant REST attempt blocked
    const crossTenantRes = await fetch(
      `${baseUrl}/api/v1/conversations/${tenantBConvoId}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantBId,
          'idempotency-key': 'idem-cross-tenant-01',
        },
        body: JSON.stringify({ type: 'TEXT', text: 'Cross-tenant leak attempt' }),
      },
    );
    expect(crossTenantRes.status).toBe(403);

    // Issue single-use WS ticket & connect Socket.IO client
    const ticketRes = await fetch(`${baseUrl}/api/v1/auth/ws-ticket`, {
      method: 'POST',
      headers: {
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
      },
    });
    expect(ticketRes.status).toBe(200);
    const { data: ticketData } = (await ticketRes.json()) as { data: { ticket: string } };

    const socket: Socket = createSocketClient(`${baseUrl}${REALTIME_NAMESPACE}`, {
      auth: { ticket: ticketData.ticket, tenantId: tenantAId },
      transports: ['websocket'],
    });

    await new Promise<void>((resolveConn, rejectConn) => {
      const timer = setTimeout(() => rejectConn(new Error('Socket connect timeout')), 5000);
      socket.on('connect', () => {
        clearTimeout(timer);
        resolveConn();
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        rejectConn(err);
      });
    });

    const tenantBJoinAck = await socket.emitWithAck('inbox.join_tenant', { tenantId: tenantBId });
    expect(tenantBJoinAck.joined).toBe(false);

    const unassignedJoinAck = await socket.emitWithAck(REALTIME_EVENTS.JOIN_CONVERSATION, {
      tenantId: tenantAId,
      conversationId: unassignedWaConvo2Id,
    });
    expect(unassignedJoinAck).toEqual({ joined: false, reason: 'ASSIGNED_SCOPE_DENIED' });

    const assignedJoinAck = await socket.emitWithAck(REALTIME_EVENTS.JOIN_CONVERSATION, {
      tenantId: tenantAId,
      conversationId: assignedConvo1Id,
    });
    expect(assignedJoinAck).toEqual({ joined: true });

    socket.disconnect();
  });

  it('rejects spoofed PNG magic bytes, enforces attachment presign, persists QUEUED + outbox, and delivers realtime Socket.IO updates', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // 1. Presign upload for PNG attachment
    const presignRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/attachments/presign`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({
          fileName: 'spoof.png',
          mimeType: 'image/png',
          sizeBytes: 128,
        }),
      },
    );
    expect(presignRes.status).toBe(201);
    const { data: spoofPresign } = (await presignRes.json()) as {
      data: { uploadUrl: string; objectKey: string };
    };

    const putSpoof = await fetch(
      spoofPresign.uploadUrl.replace('http://localhost:4000', baseUrl),
      {
        method: 'PUT',
        headers: { 'content-type': 'image/png' },
        body: Buffer.from('<html><script>alert("xss")</script></html>', 'utf8'),
      },
    );
    expect(putSpoof.status).toBe(200);

    const rejectSpoofSend = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
          'idempotency-key': 'idem-spoof-png-01',
        },
        body: JSON.stringify({
          type: 'IMAGE',
          attachments: [
            {
              objectKey: spoofPresign.objectKey,
              fileName: 'spoof.png',
              mimeType: 'image/png',
              sizeBytes: 42,
            },
          ],
        }),
      },
    );
    expect(rejectSpoofSend.status).toBe(422);

    // 2. Genuine PNG upload + message send returns QUEUED synchronously
    const validPresignRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/attachments/presign`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({
          fileName: 'jamdani-swatch.png',
          mimeType: 'image/png',
          sizeBytes: VALID_PNG_BYTES.byteLength,
        }),
      },
    );
    expect(validPresignRes.status).toBe(201);
    const { data: validPresign } = (await validPresignRes.json()) as {
      data: { uploadUrl: string; objectKey: string };
    };

    const putValid = await fetch(
      validPresign.uploadUrl.replace('http://localhost:4000', baseUrl),
      {
        method: 'PUT',
        headers: { 'content-type': 'image/png' },
        body: VALID_PNG_BYTES,
      },
    );
    expect(putValid.status).toBe(200);

    // Connect live Socket.IO listener before sending
    const ticketRes = await fetch(`${baseUrl}/api/v1/auth/ws-ticket`, {
      method: 'POST',
      headers: {
        cookie: toCookieHeader(execJar),
        'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
        'x-tenant-id': tenantAId,
      },
    });
    const { data: ticketData } = (await ticketRes.json()) as { data: { ticket: string } };
    const socket = createSocketClient(`${baseUrl}${REALTIME_NAMESPACE}`, {
      auth: { ticket: ticketData.ticket, tenantId: tenantAId },
      transports: ['websocket'],
    });

    await new Promise<void>((resolveConn, rejectConn) => {
      const timer = setTimeout(() => rejectConn(new Error('Test4 Socket connect timeout')), 4000);
      socket.on('connect', () => {
        clearTimeout(timer);
        resolveConn();
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        rejectConn(err);
      });
    });
    const joinAck = await socket.emitWithAck(REALTIME_EVENTS.JOIN_CONVERSATION, {
      tenantId: tenantAId,
      conversationId: assignedConvo1Id,
    });
    expect(joinAck).toEqual({ joined: true });

    const receivedEventPromise = new Promise<{ message: { id: string; deliveryStatus: string } }>(
      (resolveEvt) => {
        socket.once(REALTIME_EVENTS.MESSAGE_RECEIVED, (payload) => resolveEvt(payload));
      },
    );

    const statusChangedPromise = new Promise<{ messageId: string; deliveryStatus: string }>(
      (resolveEvt) => {
        socket.once(REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, (payload) => resolveEvt(payload));
      },
    );

    const sendRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
          'idempotency-key': 'idem-valid-msg-01',
        },
        body: JSON.stringify({
          type: 'TEXT',
          text: 'Apu ei jamdani color ta ready ache!',
          attachments: [
            {
              objectKey: validPresign.objectKey,
              fileName: 'jamdani-swatch.png',
              mimeType: 'image/png',
              sizeBytes: VALID_PNG_BYTES.byteLength,
            },
          ],
        }),
      },
    );
    expect(sendRes.status).toBe(201);
    const { data: queuedMsg } = (await sendRes.json()) as {
      data: { id: string; deliveryStatus: string; attachments: Array<{ signedUrl: string }> };
    };
    expect(queuedMsg.deliveryStatus).toBe('QUEUED');
    expect(queuedMsg.attachments).toHaveLength(1);

    // Download signed attachment URL returns PNG bytes
    const downloadRes = await fetch(
      queuedMsg.attachments[0]!.signedUrl.replace('http://localhost:4000', baseUrl),
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get('content-type')).toBe('image/png');

    // Idempotent replay returns identical message ID without duplicate row
    const replayRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
          'idempotency-key': 'idem-valid-msg-01',
        },
        body: JSON.stringify({
          type: 'TEXT',
          text: 'Apu ei jamdani color ta ready ache!',
          attachments: [
            {
              objectKey: validPresign.objectKey,
              fileName: 'jamdani-swatch.png',
              mimeType: 'image/png',
              sizeBytes: VALID_PNG_BYTES.byteLength,
            },
          ],
        }),
      },
    );
    expect(replayRes.status).toBe(201);
    const { data: replayedMsg } = (await replayRes.json()) as { data: { id: string } };
    expect(replayedMsg.id).toBe(queuedMsg.id);

    const receivedEvt = await receivedEventPromise;
    expect(receivedEvt.message.id).toBe(queuedMsg.id);

    // Verify outbox row persisted with message-outbound queue
    const outboxRows = await tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.aggregateType, 'message'),
            eq(outboxEvents.aggregateId, queuedMsg.id),
          ),
        ),
    );
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]!.queueName).toBe('message-outbound');

    // Simulate Redis emitter broadcast from worker & DB update to SENT
    const workerRedis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    const emitter = new Emitter(workerRedis).of(REALTIME_NAMESPACE);
    await tenantDb.withSystemBypass((tx) =>
      tx
        .update(messages)
        .set({
          deliveryStatus: 'SENT',
          externalMessageId: 'mid.loopback.worker-test-1',
          sentAt: new Date(),
        })
        .where(eq(messages.id, queuedMsg.id)),
    );
    emitter
      .to(`tenant:${tenantAId}:conversation:${assignedConvo1Id}`)
      .emit(REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, {
        tenantId: tenantAId,
        conversationId: assignedConvo1Id,
        messageId: queuedMsg.id,
        deliveryStatus: 'SENT',
        externalMessageId: 'mid.loopback.worker-test-1',
        providerErrorCode: null,
        providerErrorMessage: null,
        sentAt: new Date().toISOString(),
      });

    const statusEvt = await statusChangedPromise;
    expect(statusEvt.messageId).toBe(queuedMsg.id);
    expect(statusEvt.deliveryStatus).toBe('SENT');

    socket.disconnect();
    workerRedis.disconnect();
  });

  it('supports cursor pagination, notes creation for staff, saved replies CRUD, and webhook ingestion deduplication', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');

    // Create staff internal note on assigned conversation
    const createNoteRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/notes`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(execJar),
          'x-csrf-token': execJar[COOKIE_CSRF_TOKEN] ?? '',
          'x-tenant-id': tenantAId,
        },
        body: JSON.stringify({ body: 'Customer asked for maroon Jamdani before Eid.' }),
      },
    );
    expect(createNoteRes.status).toBe(201);

    const listNotesRes = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/notes`,
      {
        headers: {
          cookie: toCookieHeader(execJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(listNotesRes.status).toBe(200);
    const { data: notesList } = (await listNotesRes.json()) as {
      data: Array<{ body: string }>;
    };
    expect(notesList.some((n) => n.body.includes('maroon Jamdani'))).toBe(true);

    // Cursor pagination (limit=2) returns latest 2 chronologically, then nextCursor returns older ones
    const page1Res = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages?limit=2`,
      {
        headers: {
          cookie: toCookieHeader(execJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      data: Array<{ id: string }>;
      meta: { pagination: { nextCursor: string | null; hasMore: boolean } };
    };
    expect(page1.data).toHaveLength(2);
    expect(page1.meta.pagination.hasMore).toBe(true);
    expect(page1.meta.pagination.nextCursor).toBeTruthy();

    const page2Res = await fetch(
      `${baseUrl}/api/v1/conversations/${assignedConvo1Id}/messages?limit=2&cursor=${encodeURIComponent(page1.meta.pagination.nextCursor!)}`,
      {
        headers: {
          cookie: toCookieHeader(execJar),
          'x-tenant-id': tenantAId,
        },
      },
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as { data: Array<{ id: string }> };
    const overlap = page2.data.filter((m) => page1.data.some((p1) => p1.id === m.id));
    expect(overlap).toHaveLength(0);

    // Inbound event deduplication via ingestNormalizedEvent
    const ingest1 = await messagesService.ingestNormalizedEvent({
      provider: 'LOOPBACK',
      channel: 'MESSENGER',
      externalAccountId: 'fb_page_dhaka_loom_001',
      externalEventId: 'evt_dup_1',
      eventType: 'MESSAGE_RECEIVED',
      externalThreadId: 'psid_dhaka_farhana_01',
      externalUserId: 'psid_dhaka_farhana_01',
      externalMessageId: 'mid_dup_test_999',
      messageType: 'TEXT',
      body: 'Confirm Banani house 24 please.',
      attachments: [],
      occurredAt: new Date().toISOString(),
    });
    expect(ingest1.deduplicated).toBe(false);

    const ingest2 = await messagesService.ingestNormalizedEvent({
      provider: 'LOOPBACK',
      channel: 'MESSENGER',
      externalAccountId: 'fb_page_dhaka_loom_001',
      externalEventId: 'evt_dup_2',
      eventType: 'MESSAGE_RECEIVED',
      externalThreadId: 'psid_dhaka_farhana_01',
      externalUserId: 'psid_dhaka_farhana_01',
      externalMessageId: 'mid_dup_test_999',
      messageType: 'TEXT',
      body: 'Confirm Banani house 24 please.',
      attachments: [],
      occurredAt: new Date().toISOString(),
    });
    expect(ingest2.deduplicated).toBe(true);
    expect(ingest2.messageId).toBe(ingest1.messageId);
  });
});
