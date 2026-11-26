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
import { seedPhase12AutomationKnowledge } from '../../core/database/seeds/phase12-automation-knowledge.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import type { AiHttpFetch } from '../../integrations/ai/ai-provider.interface.js';
import { AiAssistanceService } from './ai-assistance.service.js';

function resolvePhase12TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase12_test';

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

describe('Phase 12 Automation, Knowledge Base & AI Integration Tests (TEST-093, 094, 096, 099, 100, 102 & RLS)', () => {
  const { migratorUrl, appUrl } = resolvePhase12TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let aiService: AiAssistanceService;
  let baseUrl = '';

  let tenantAId = '';
  let conversationId = '';
  let internalCatId = '';
  let internalArticleId = '';
  let sharedArticleId = '';
  let retiredArticleId = '';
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
    const tenantsSeed = await seedDevTenants(migratorUrl);
    await seedDevAuthUsers(migratorUrl);
    await seedPhase05Customers(migratorUrl);
    const inboxSeed = await seedPhase06Inbox(migratorUrl);
    const p12Seed = await seedPhase12AutomationKnowledge(migratorUrl);

    tenantAId = tenantsSeed.tenantAId;
    conversationId = inboxSeed.conversationIds[0]!;
    internalCatId = p12Seed.knowledgeCategoryIds[0]!;
    internalArticleId = p12Seed.knowledgeArticleIds[0]!;
    sharedArticleId = p12Seed.knowledgeArticleIds[2]!;
    retiredArticleId = p12Seed.knowledgeArticleIds[4]!;

    // Seed active Growth subscription on tenantAId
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

    aiService = app.get(AiAssistanceService);
    baseUrl = (await app.getUrl()).replace('127.0.0.1', 'localhost');
  }, 90000);

  afterAll(async () => {
    if (aiService) {
      aiService.setHttpFetcherForTesting(null);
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

  it('passes verify-rls.sql (0 rows) and enforces append-only REVOKE on employee_acknowledgments', async () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
    const sqlQuery = readFileSync(resolve(repoRoot, 'scripts/security/verify-rls.sql'), 'utf8');
    const rlsRes = await migratorPool.query(sqlQuery);
    expect(rlsRes.rows).toHaveLength(0);

    const appPool = new Pool({ connectionString: appUrl, max: 1 });
    try {
      await expect(
        appPool.query(`UPDATE employee_acknowledgments SET acknowledged_at = NOW()`),
      ).rejects.toThrow(/permission denied/i);
      await expect(appPool.query(`DELETE FROM employee_acknowledgments`)).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      await appPool.end();
    }
  });

  it('enforces KB visibility boundaries, RETIRED exclusion, and acknowledgment reset on new versions (TEST-099, 100, 102)', async () => {
    const opsMgrJar = await loginUser('ops@local.operixbd.com');
    const execJar = await loginUser('exec@local.operixbd.com');
    const clientJar = await loginUser('client@local.operixbd.com');

    // 1. Client user cannot view INTERNAL_ONLY article (403) and default search omits RETIRED
    const clientInternalRes = await authedFetch(
      clientJar,
      `/knowledge/articles/${internalArticleId}`,
    );
    expect(clientInternalRes.status).toBe(403);

    const clientListRes = await authedFetch(clientJar, `/knowledge/articles`);
    expect(clientListRes.status).toBe(200);
    const clientListJson = (await clientListRes.json()) as {
      data: Array<{ id: string; visibility: string; status: string }>;
    };
    expect(clientListJson.data.some((a) => a.id === sharedArticleId)).toBe(true);
    expect(clientListJson.data.some((a) => a.id === internalArticleId)).toBe(false);
    expect(clientListJson.data.some((a) => a.id === retiredArticleId)).toBe(false);

    // 2. Ops creates INTERNAL_ONLY SOP v1 with requiresAcknowledgment=true; Exec acknowledges v1
    const createRes = await authedFetch(opsMgrJar, '/knowledge/articles', {
      method: 'POST',
      body: {
        categoryId: internalCatId,
        title: 'Returns Restock Inspection Checklist',
        visibility: 'INTERNAL_ONLY',
        bodyMarkdown: '# Step 1\nInspect <script>alert(1)</script> seal carefully before restock.',
        tags: ['returns', 'sop'],
        requiresAcknowledgment: true,
        status: 'PUBLISHED',
      },
    });
    expect(createRes.status).toBe(201);
    const { data: v1Detail } = (await createRes.json()) as {
      data: { id: string; currentVersionId: string; bodyMarkdown: string; currentVersion: number };
    };
    expect(v1Detail.bodyMarkdown).not.toContain('<script>');
    expect(v1Detail.currentVersion).toBe(1);

    const ackV1Res = await authedFetch(execJar, `/knowledge/articles/${v1Detail.id}/acknowledge`, {
      method: 'POST',
      idempotent: true,
      body: { versionId: v1Detail.currentVersionId },
    });
    expect(ackV1Res.status).toBe(201);

    // 3. Updating to v2 resets userAcknowledgedCurrentVersion to false until v2 is acknowledged (TEST-100)
    const updateRes = await authedFetch(opsMgrJar, `/knowledge/articles/${v1Detail.id}`, {
      method: 'PATCH',
      body: {
        bodyMarkdown: '# Step 1 (v2)\nPhotograph damaged barcode and restock intact units.',
        requiresAcknowledgment: true,
      },
    });
    expect(updateRes.status).toBe(200);
    const { data: v2Detail } = (await updateRes.json()) as {
      data: { currentVersion: number; currentVersionId: string };
    };
    expect(v2Detail.currentVersion).toBe(2);

    const execCheckV2 = await authedFetch(execJar, `/knowledge/articles/${v1Detail.id}`);
    const execCheckJson = (await execCheckV2.json()) as {
      data: { userAcknowledgedCurrentVersion: boolean };
    };
    expect(execCheckJson.data.userAcknowledgedCurrentVersion).toBe(false);

    // Acknowledging outdated v1 returns 422
    const staleAck = await authedFetch(execJar, `/knowledge/articles/${v1Detail.id}/acknowledge`, {
      method: 'POST',
      idempotent: true,
      body: { versionId: v1Detail.currentVersionId },
    });
    expect(staleAck.status).toBe(422);

    // Acknowledging active v2 succeeds & manager summary counts it (TEST-102)
    const ackV2Res = await authedFetch(execJar, `/knowledge/articles/${v1Detail.id}/acknowledge`, {
      method: 'POST',
      idempotent: true,
      body: { versionId: v2Detail.currentVersionId },
    });
    expect(ackV2Res.status).toBe(201);

    const ackSummaryRes = await authedFetch(opsMgrJar, '/knowledge/acknowledgments/summary');
    expect(ackSummaryRes.status).toBe(200);
    const ackSummaryJson = (await ackSummaryRes.json()) as {
      data: Array<{ articleId: string; acknowledgedCount: number; currentVersion: number }>;
    };
    const sopRow = ackSummaryJson.data.find((r) => r.articleId === v1Detail.id);
    expect(sopRow?.currentVersion).toBe(2);
    expect(sopRow?.acknowledgedCount).toBeGreaterThanOrEqual(1);
  });

  it('enforces immutable ACTIVE workflow versions (422), loop depth <= 5 guard, and DLQ run retry (TEST-093, 096)', async () => {
    const opsMgrJar = await loginUser('ops@local.operixbd.com');

    // 1. Create v1 DRAFT and activate it
    const createWf = await authedFetch(opsMgrJar, '/workflows', {
      method: 'POST',
      body: {
        name: 'Auto-Tag VIP Inquiries',
        triggerEvent: 'conversation.inbound_received',
        definitionJson: {
          matchMode: 'AND',
          conditions: [{ field: 'messageText', operator: 'contains', value: 'urgent' }],
          actions: [
            { type: 'ADD_TAG', config: { tag: 'vip-urgent' } },
            { type: 'CREATE_FOLLOWUP', config: { note: 'Follow up VIP inquiry' } },
          ],
        },
      },
    });
    expect(createWf.status).toBe(201);
    const { data: wf } = (await createWf.json()) as {
      data: { id: string; versions: Array<{ id: string; version: number; status: string }> };
    };
    const v1Id = wf.versions[0]!.id;

    const actV1 = await authedFetch(opsMgrJar, `/workflows/${wf.id}/activate`, {
      method: 'POST',
      body: { versionId: v1Id },
    });
    expect(actV1.status).toBe(201);

    // 2. Attempting direct PATCH on ACTIVE v1 version MUST return 422 (TEST-093)
    const illegalPatch = await authedFetch(opsMgrJar, `/workflows/${wf.id}/versions/${v1Id}`, {
      method: 'PATCH',
      body: { name: 'Mutated In-Place Attempt' },
    });
    expect(illegalPatch.status).toBe(422);

    // 3. PATCH /workflows/:id clones v2 DRAFT without altering v1; activating v2 archives v1
    const cloneV2 = await authedFetch(opsMgrJar, `/workflows/${wf.id}`, {
      method: 'PATCH',
      body: {
        definitionJson: {
          matchMode: 'AND',
          conditions: [{ field: 'messageText', operator: 'contains', value: 'urgent' }],
          actions: [
            { type: 'ADD_TAG', config: { tag: 'vip-urgent-v2' } },
            { type: 'CREATE_FOLLOWUP', config: { note: 'Priority SLA 5m' } },
          ],
        },
      },
    });
    expect(cloneV2.status).toBe(200);
    const { data: clonedWf } = (await cloneV2.json()) as {
      data: { versions: Array<{ id: string; version: number; status: string }> };
    };
    const v2Draft = clonedWf.versions.find((v) => v.version === 2)!;
    expect(v2Draft.status).toBe('DRAFT');

    const actV2 = await authedFetch(opsMgrJar, `/workflows/${wf.id}/activate`, {
      method: 'POST',
      body: { versionId: v2Draft.id },
    });
    expect(actV2.status).toBe(201);
    const { data: activatedV2 } = (await actV2.json()) as {
      data: { versions: Array<{ version: number; status: string }> };
    };
    expect(activatedV2.versions.find((v) => v.version === 1)?.status).toBe('ARCHIVED');
    expect(activatedV2.versions.find((v) => v.version === 2)?.status).toBe('ACTIVE');

    // 4. Loop depth=6 triggers deterministic LOOP_GUARD_ABORT
    const loopRes = await authedFetch(opsMgrJar, '/workflows/evaluate-trigger', {
      method: 'POST',
      body: {
        triggerEvent: 'conversation.inbound_received',
        depth: 6,
        payload: { conversationId, messageText: 'urgent check' },
      },
    });
    expect(loopRes.status).toBe(201);
    const loopJson = (await loopRes.json()) as {
      data: { abortedLoopGuard: boolean; executedRunIds: string[] };
    };
    expect(loopJson.data.abortedLoopGuard).toBe(true);
    expect(loopJson.data.executedRunIds).toHaveLength(0);

    // 5. Simulate step failure -> DEAD_LETTERED run -> Retry transitions to SUCCEEDED (TEST-096)
    const failRunRes = await authedFetch(opsMgrJar, '/workflows/evaluate-trigger', {
      method: 'POST',
      body: {
        triggerEvent: 'conversation.inbound_received',
        depth: 1,
        simulateStepFailure: true,
        payload: { conversationId, messageText: 'urgent delivery inquiry' },
      },
    });
    expect(failRunRes.status).toBe(201);

    const deadRunsRes = await authedFetch(
      opsMgrJar,
      `/workflows/${wf.id}/runs?status=DEAD_LETTERED`,
    );
    const deadRunsJson = (await deadRunsRes.json()) as { data: Array<{ id: string }> };
    expect(deadRunsJson.data.length).toBeGreaterThanOrEqual(1);
    const deadRunId = deadRunsJson.data[0]!.id;

    const retryRes = await authedFetch(opsMgrJar, `/workflows/runs/${deadRunId}/retry`, {
      method: 'POST',
      body: { reason: 'Retried after queue restored' },
    });
    expect(retryRes.status).toBe(201);
    const retriedDetail = (await retryRes.json()) as {
      data: { run: { status: string }; steps: Array<{ status: string }> };
    };
    expect(retriedDetail.data.run.status).toBe('SUCCEEDED');
    expect(retriedDetail.data.steps.every((s) => s.status === 'SUCCEEDED')).toBe(true);
  });

  it('enforces ai_enabled=false (403), strips PII before AI API call, and handles provider timeout cleanly (TEST-094)', async () => {
    const opsMgrJar = await loginUser('ops@local.operixbd.com');
    const execJar = await loginUser('exec@local.operixbd.com');
    const db = drizzle(migratorPool, { schema });

    // Seed a buyer message containing sensitive PII on conversationId
    await migratorPool.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
    await db.insert(schema.messages).values({
      tenantId: tenantAId,
      conversationId,
      senderType: 'CUSTOMER',
      direction: 'INBOUND',
      messageType: 'TEXT',
      body:
        'Ami Rahim (+8801712345678, rahim@mail.com) House 24, Road 11, Banani Dhaka — delivery charge koto?',
      deliveryStatus: 'DELIVERED',
    });

    const msgCountBefore = (
      await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(and(eq(schema.messages.tenantId, tenantAId), eq(schema.messages.conversationId, conversationId)))
    ).length;

    // 1. Disable AI on tenantSettings -> API-068 must reject with 403
    const disableRes = await authedFetch(opsMgrJar, `/clients/${tenantAId}/settings`, {
      method: 'PATCH',
      body: { aiEnabled: false },
    });
    expect(disableRes.status).toBe(200);

    const blockedSuggest = await authedFetch(execJar, `/conversations/${conversationId}/ai-suggest`, {
      method: 'POST',
      body: { taskType: 'SUGGEST_REPLY', locale: 'bn' },
    });
    expect(blockedSuggest.status).toBe(403);

    // 2. Re-enable AI -> intercept outgoing Gemini HTTP payload & verify 0 raw PII transmitted
    const enableRes = await authedFetch(opsMgrJar, `/clients/${tenantAId}/settings`, {
      method: 'PATCH',
      body: { aiEnabled: true, aiPiiRedaction: true },
    });
    expect(enableRes.status).toBe(200);

    let sentPayloadBody = '';
    const verifyingFetch: AiHttpFetch = async (_url, init) => {
      sentPayloadBody = String(init.body ?? '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          output_text: 'ঢাকা মেট্রোতে ডেলিভারি চার্জ ৬০ টাকা এবং ঢাকার বাইরে ১২০ টাকা।',
        }),
        text: async () => '',
      };
    };
    aiService.setHttpFetcherForTesting(verifyingFetch);

    const okSuggest = await authedFetch(execJar, `/conversations/${conversationId}/ai-suggest`, {
      method: 'POST',
      body: {
        taskType: 'SUGGEST_REPLY',
        locale: 'bn',
        additionalContext: 'delivery charge Banani',
      },
    });
    expect(okSuggest.status).toBe(201);
    const okJson = (await okSuggest.json()) as {
      data: {
        disclaimer: string;
        piiRedacted: boolean;
        fallbackUsed: boolean;
        text: string;
        sources: Array<{ articleId: string; title: string }>;
      };
    };

    expect(okJson.data.disclaimer).toBe('AI_GENERATED_REVIEW_REQUIRED');
    expect(okJson.data.piiRedacted).toBe(true);
    expect(okJson.data.fallbackUsed).toBe(false);
    expect(okJson.data.sources.some((s) => s.articleId === retiredArticleId)).toBe(false);
    expect(okJson.data.sources.some((s) => s.articleId === internalArticleId)).toBe(false);

    // Verify outbound LLM body strictly redacted phone/email/address
    expect(sentPayloadBody).not.toContain('01712345678');
    expect(sentPayloadBody).not.toContain('rahim@mail.com');
    expect(sentPayloadBody).not.toContain('Road 11');
    expect(sentPayloadBody).toContain('[PHONE_REDACTED]');
    expect(sentPayloadBody).toContain('[EMAIL_REDACTED]');
    expect(sentPayloadBody).toContain('[ADDRESS_REDACTED]');

    // Verify ADR-009: suggestion NEVER inserts or auto-sends a customer message!
    const msgCountAfter = (
      await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(and(eq(schema.messages.tenantId, tenantAId), eq(schema.messages.conversationId, conversationId)))
    ).length;
    expect(msgCountAfter).toBe(msgCountBefore);

    // 3. Provider outage/504 -> safe degraded fallback returned cleanly without HTTP 500
    aiService.setHttpFetcherForTesting(async () => {
      throw new Error('504 Gateway Timeout from AI provider');
    });
    const fallbackRes = await authedFetch(execJar, `/conversations/${conversationId}/ai-suggest`, {
      method: 'POST',
      body: { taskType: 'SUGGEST_REPLY', locale: 'en' },
    });
    expect(fallbackRes.status).toBe(201);
    const fbJson = (await fallbackRes.json()) as {
      data: { fallbackUsed: boolean; disclaimer: string; text: string };
    };
    expect(fbJson.data.fallbackUsed).toBe(true);
    expect(fbJson.data.disclaimer).toBe('AI_GENERATED_REVIEW_REQUIRED');
    expect(fbJson.data.text.length).toBeGreaterThan(10);
  });
});
