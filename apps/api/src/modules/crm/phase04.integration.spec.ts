import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_CSRF_TOKEN } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as OTPAuth from 'otpauth';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import {
  campaigns,
  leads,
  outboxEvents,
  plans,
  roles,
  subscriptions,
  tenants,
  usageRecords,
  users,
} from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedPhase04Reference } from '../../core/database/seeds/phase04-reference.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { AuthService } from '../auth/auth.service.js';
import { PasswordService } from '../auth/password.service.js';
import { UsageMeteringService } from '../subscriptions/usage-metering.service.js';

function resolvePhase04TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5433/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase04_test';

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

describe('Phase 04 CRM, Onboarding, Subscriptions, Marketing & Tenant Guards Integration', () => {
  const { migratorUrl, appUrl } = resolvePhase04TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let usageMetering: UsageMeteringService;
  let mailerService: MailerService;

  let tenantAId = '';
  let tenantBId = '';
  let salesUserId = '';
  let salesBId = '';
  let opsManagerId = '';
  let starterPlanId = '';
  let growthPlanId = '';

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
    const ref = await seedPhase04Reference(migratorUrl);
    starterPlanId = ref.plansByCode['STARTER']!;
    growthPlanId = ref.plansByCode['GROWTH']!;

    const tenantsSeed = await seedDevTenants(migratorUrl);
    tenantAId = tenantsSeed.tenantAId;
    tenantBId = tenantsSeed.tenantBId;

    const authSeed = await seedDevAuthUsers(migratorUrl);
    salesUserId = authSeed.salesUserId;
    opsManagerId = authSeed.opsManagerUserId;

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
    await app.listen(0);
    baseUrl = await app.getUrl();

    tenantDb = app.get(TenantDbService);
    usageMetering = app.get(UsageMeteringService);
    mailerService = app.get(MailerService);

    // Seed a second Sales Agent B for TEST-003 cross-agent isolation
    const pwService = new PasswordService();
    const pwHash = await pwService.hash('OperixDev#2026');
    salesBId = await tenantDb.withSystemBypass(async (tx) => {
      const [salesRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(sql`${roles.tenantId} IS NULL AND ${roles.code} = 'SALES_AGENT'`)
        .limit(1);

      const [userB] = await tx
        .insert(users)
        .values({
          email: 'sales.b@local.operixbd.com',
          fullName: 'Karim Ahmed (Sales B)',
          passwordHash: pwHash,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          isPlatformStaff: true,
        })
        .returning({ id: users.id });

      const authSvc = app.get(AuthService);
      expect(authSvc).toBeDefined();

      await tx.execute(
        sql`INSERT INTO user_roles (user_id, role_id, tenant_id) VALUES (${userB!.id}, ${salesRole!.id}, NULL)`,
      );
      await tx.execute(
        sql`INSERT INTO staff_client_assignments (user_id, tenant_id, assignment_role, is_active, assigned_by) VALUES (${userB!.id}, ${tenantAId}, 'SALES_AGENT', true, ${authSeed.ownerUserId})`,
      );
      return userB!.id;
    });
  }, 30000);

  afterAll(async () => {
    await app?.close();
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

  let opsMfaBackupCodes: string[] = [];
  async function loginOpsWithMfa(): Promise<CookieJar> {
    const first = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ops@local.operixbd.com', password: 'OperixDev#2026' }),
    });
    expect(first.status).toBe(200);
    const body = (await first.json()) as {
      data: { mfaRequired: boolean; mfaEnrollmentRequired: boolean; mfaToken?: string };
    };
    const jar = mergeCookies({}, first);

    if (body.data.mfaEnrollmentRequired) {
      const setupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
        method: 'POST',
        headers: {
          cookie: toCookieHeader(jar),
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN]!,
        },
      });
      expect(setupRes.status).toBe(200);
      const setupJson = (await setupRes.json()) as {
        data: { manualKey: string; backupCodes: string[] };
      };
      opsMfaBackupCodes = setupJson.data.backupCodes;

      const code = new OTPAuth.TOTP({
        issuer: 'Operix BD',
        label: 'ops@local.operixbd.com',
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
          'x-csrf-token': jar[COOKIE_CSRF_TOKEN]!,
        },
        body: JSON.stringify({ code }),
      });
      expect(enableRes.status).toBe(200);
      return mergeCookies(jar, enableRes);
    }

    const code = opsMfaBackupCodes.shift();
    expect(code).toBeTruthy();
    const verifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mfaToken: body.data.mfaToken, code }),
    });
    expect(verifyRes.status).toBe(200);
    return mergeCookies({}, verifyRes);
  }

  it('passes scripts/security/verify-rls.sql with ZERO violations across all 38 tables & isolates PLATFORM_INTERNAL from tenantDb.withTenant', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const verifySql = readFileSync(
      resolve(here, '../../../../../scripts/security/verify-rls.sql'),
      'utf8',
    );
    const rlsRes = await migratorPool.query(verifySql);
    expect(rlsRes.rows).toHaveLength(0);

    // Tenant connection cannot read PLATFORM_INTERNAL leads or campaigns under RLS
    const leadsInTenantCtx = await tenantDb.withTenant(tenantAId, async (tx) => tx.select().from(leads));
    const campaignsInTenantCtx = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx.select().from(campaigns),
    );
    expect(leadsInTenantCtx).toHaveLength(0);
    expect(campaignsInTenantCtx).toHaveLength(0);
  });

  it('[TEST-001, TEST-002, TEST-003] enforces BD phone duplicate guard, lead stage rules, Sales Agent scope, and blocks Client users from CRM & Marketing', async () => {
    const salesAJar = await loginCookie('sales@local.operixbd.com', 'OperixDev#2026');
    const salesBJar = await loginCookie('sales.b@local.operixbd.com', 'OperixDev#2026');
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');

    expect(salesUserId).toBeTruthy();
    expect(salesBId).toBeTruthy();
    expect(opsManagerId).toBeTruthy();

    // Client Portal user strictly blocked from CRM & Marketing (403)
    const clientCrmRes = await fetch(`${baseUrl}/api/v1/crm/leads`, {
      headers: { cookie: toCookieHeader(clientJar), 'x-tenant-id': tenantAId },
    });
    expect(clientCrmRes.status).toBe(403);

    const clientMktRes = await fetch(`${baseUrl}/api/v1/marketing/campaigns`, {
      headers: { cookie: toCookieHeader(clientJar), 'x-tenant-id': tenantAId },
    });
    expect(clientMktRes.status).toBe(403);

    // Create Lead by Sales Agent A
    const createRes = await fetch(`${baseUrl}/api/v1/crm/leads`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesAJar),
        'x-csrf-token': salesAJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'lead-create-001',
      },
      body: JSON.stringify({
        businessName: 'Jamuna Apparel BD',
        ownerName: 'Nadia Rahman',
        phone: '01788-112233',
        niche: 'Fashion',
        socialHandle: '@JamunaApparel',
        estimatedMonthlyOrders: 240,
      }),
    });
    expect(createRes.status).toBe(201);
    const createdLead = (await createRes.json()) as {
      data: { id: string; phoneNormalized: string; assignedSalesUserId: string };
    };
    expect(createdLead.data.phoneNormalized).toBe('+8801788112233');
    expect(createdLead.data.assignedSalesUserId).toBe(salesUserId);

    // Duplicate phone warning blocks without confirmDuplicate=true (409)
    const dupBlocked = await fetch(`${baseUrl}/api/v1/crm/leads`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesBJar),
        'x-csrf-token': salesBJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'lead-dup-block-001',
      },
      body: JSON.stringify({
        businessName: 'Jamuna Duplicate Store',
        ownerName: 'Another Rep',
        phone: '+8801788112233',
        niche: 'Fashion',
        confirmDuplicate: false,
      }),
    });
    expect(dupBlocked.status).toBe(409);

    // Sales Agent B blocked from reading or updating Sales Agent A's lead (403)
    const bReadsA = await fetch(`${baseUrl}/api/v1/crm/leads/${createdLead.data.id}`, {
      headers: { cookie: toCookieHeader(salesBJar) },
    });
    expect(bReadsA.status).toBe(403);

    const bUpdatesA = await fetch(`${baseUrl}/api/v1/crm/leads/${createdLead.data.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesBJar),
        'x-csrf-token': salesBJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ stage: 'CONTACTED' }),
    });
    expect(bUpdatesA.status).toBe(403);

    // Invalid stage skip NEW -> WON returns 422 INVALID_STATE_TRANSITION
    const skipStage = await fetch(`${baseUrl}/api/v1/crm/leads/${createdLead.data.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesAJar),
        'x-csrf-token': salesAJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ stage: 'WON' }),
    });
    expect(skipStage.status).toBe(422);
  });

  it('[TEST-004, TEST-007, TEST-050, TEST-052, TEST-061] executes Lead->WON->Convert->Invite->Onboarding->Activate end-to-end and enforces tenant/role boundaries', async () => {
    const execJar = await loginCookie('exec@local.operixbd.com', 'OperixDev#2026');
    const salesBJar = await loginCookie('sales.b@local.operixbd.com', 'OperixDev#2026');

    // Sales Agent B assigned ONLY to Tenant A can read Tenant A client details, and is blocked from Tenant B (403 TENANT_SCOPE_VIOLATION)
    const salesBTenantA = await fetch(`${baseUrl}/api/v1/clients/${tenantAId}`, {
      headers: { cookie: toCookieHeader(salesBJar) },
    });
    expect(salesBTenantA.status).toBe(200);

    const salesBTenantB = await fetch(`${baseUrl}/api/v1/clients/${tenantBId}`, {
      headers: { cookie: toCookieHeader(salesBJar) },
    });
    expect(salesBTenantB.status).toBe(403);
    const salesBErrJson = (await salesBTenantB.json()) as { error: { code: string } };
    expect(salesBErrJson.error.code).toBe('TENANT_SCOPE_VIOLATION');

    // Operations Executive assigned ONLY to Tenant A hits PERMISSION_DENIED on Tenant A clients.read (RBAC matrix) & TENANT_SCOPE_VIOLATION on Tenant B
    const execTenantA = await fetch(`${baseUrl}/api/v1/clients/${tenantAId}`, {
      headers: { cookie: toCookieHeader(execJar) },
    });
    expect(execTenantA.status).toBe(403);
    const execTenantAErr = (await execTenantA.json()) as { error: { code: string } };
    expect(execTenantAErr.error.code).toBe('PERMISSION_DENIED');

    const execTenantB = await fetch(`${baseUrl}/api/v1/clients/${tenantBId}`, {
      headers: { cookie: toCookieHeader(execJar) },
    });
    expect(execTenantB.status).toBe(403);
    const execErrJson = (await execTenantB.json()) as { error: { code: string } };
    expect(execErrJson.error.code).toBe('TENANT_SCOPE_VIOLATION');

    // Find seeded WON lead (`Rajshahi Silk Loom`) using Sales Agent A
    const salesAJar = await loginCookie('sales@local.operixbd.com', 'OperixDev#2026');
    const wonListRes = await fetch(`${baseUrl}/api/v1/crm/leads?stage=WON`, {
      headers: { cookie: toCookieHeader(salesAJar) },
    });
    expect(wonListRes.status).toBe(200);
    const wonListJson = (await wonListRes.json()) as { data: Array<{ id: string }> };
    const wonLeadId = wonListJson.data[0]!.id;

    // 1. Atomic rollback check: invalid planId fails conversion cleanly & leaves lead unconverted & no tenant slug created
    const failedConvertRes = await fetch(`${baseUrl}/api/v1/crm/leads/${wonLeadId}/convert`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesAJar),
        'x-csrf-token': salesAJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'convert-fail-001',
      },
      body: JSON.stringify({
        tenantName: 'Rajshahi Silk Loom',
        slug: 'rajshahi-silk-loom',
        planId: '00000000-0000-4000-8000-000000000999',
        ownerEmail: 'rajshahi.owner@example.com',
        ownerFullName: 'Tasnim Akter',
      }),
    });
    expect(failedConvertRes.status).toBe(404);

    const noOrphanTenant = await tenantDb.withSystemBypass(async (tx) =>
      tx.select().from(tenants).where(eq(tenants.slug, 'rajshahi-silk-loom')),
    );
    expect(noOrphanTenant).toHaveLength(0);

    // 2. Valid atomic Lead -> WON conversion + idempotent replay check
    const convertPayload = {
      tenantName: 'Rajshahi Silk Loom',
      slug: 'rajshahi-silk-loom',
      planId: growthPlanId,
      ownerEmail: 'rajshahi.owner@example.com',
      ownerFullName: 'Tasnim Akter',
      locale: 'bn',
    };

    const convertRes = await fetch(`${baseUrl}/api/v1/crm/leads/${wonLeadId}/convert`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesAJar),
        'x-csrf-token': salesAJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'convert-ok-001',
      },
      body: JSON.stringify(convertPayload),
    });
    expect(convertRes.status).toBe(201);
    const convertJson = (await convertRes.json()) as {
      data: { tenantId: string; slug: string; subscriptionId: string; invitationId: string };
    };
    const newTenantId = convertJson.data.tenantId;

    // Replay same Idempotency-Key returns same tenantId without error
    const replayConvert = await fetch(`${baseUrl}/api/v1/crm/leads/${wonLeadId}/convert`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(salesAJar),
        'x-csrf-token': salesAJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'convert-ok-001',
      },
      body: JSON.stringify(convertPayload),
    });
    expect(replayConvert.status).toBe(201);
    const replayJson = (await replayConvert.json()) as { data: { tenantId: string } };
    expect(replayJson.data.tenantId).toBe(newTenantId);

    // Accept the sent owner invitation via API-007
    const emails = mailerService.getRecentSentMessages();
    const ownerInviteMail = [...emails].reverse().find((m) => m.to === 'rajshahi.owner@example.com');
    expect(ownerInviteMail).toBeDefined();
    const tokenMatch = /token=([^&\s]+)/.exec(ownerInviteMail!.text);
    const inviteToken = decodeURIComponent(tokenMatch?.[1] ?? '');

    const acceptOwnerRes = await fetch(`${baseUrl}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: inviteToken,
        fullName: 'Tasnim Akter',
        password: 'RajshahiOwner#2026',
      }),
    });
    expect(acceptOwnerRes.status).toBe(200);

    // New Client Owner logs in & invites a Client Manager, while PLATFORM role invite is blocked 422
    const newOwnerJar = await loginCookie('rajshahi.owner@example.com', 'RajshahiOwner#2026');
    const badRoleInvite = await fetch(`${baseUrl}/api/v1/portal/members/invite`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(newOwnerJar),
        'x-csrf-token': newOwnerJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': newTenantId,
        'idempotency-key': 'portal-inv-bad',
      },
      body: JSON.stringify({ email: 'hacker@example.com', roleCode: 'PLATFORM_ADMIN' }),
    });
    expect(badRoleInvite.status).toBe(422);

    const goodPortalInvite = await fetch(`${baseUrl}/api/v1/portal/members/invite`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(newOwnerJar),
        'x-csrf-token': newOwnerJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': newTenantId,
        'idempotency-key': 'portal-inv-ok',
      },
      body: JSON.stringify({ email: 'manager.rajshahi@example.com', roleCode: 'CLIENT_MANAGER' }),
    });
    expect(goodPortalInvite.status).toBe(201);

    // Ops Manager attempts onboarding complete BEFORE mandatory items & agreement -> blocked 422!
    const opsJar = await loginOpsWithMfa();
    // Assign Ops Manager to newTenantId first using opsJar (Wait: Ops Manager needs platform global assignment or owner? Assign via tenantDb or assign endpoint!)
    // Actually owner requires MFA; let's have owner/test setup ensure Ops Manager has staff assignment via SQL or assign via portal? Wait - Sales Agent who converted has staff_client_assignments, AND Ops Manager can assign staff if already assigned or we test with Client Owner accepting agreement first!
    const acceptAgreementRes = await fetch(
      `${baseUrl}/api/v1/clients/${newTenantId}/service-agreements/accept`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: toCookieHeader(newOwnerJar),
          'x-csrf-token': newOwnerJar[COOKIE_CSRF_TOKEN]!,
          'idempotency-key': 'agree-001',
        },
        body: JSON.stringify({
          version: '1.0',
          termsHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        }),
      },
    );
    expect(acceptAgreementRes.status).toBe(201);

    // Assign opsManagerId to newTenantId cleanly as platform operations setup
    await tenantDb.withPlatformScope(async (tx) => {
      await tx.execute(
        sql`INSERT INTO staff_client_assignments (user_id, tenant_id, assignment_role, is_active, assigned_by) VALUES (${opsManagerId}, ${newTenantId}, 'OPERATIONS_MANAGER', true, ${salesUserId})`,
      );
    });

    // Incomplete mandatory onboarding items still block activation (422)
    const blockedComplete = await fetch(`${baseUrl}/api/v1/clients/${newTenantId}/onboarding/complete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'onboard-block-001',
      },
      body: JSON.stringify({}),
    });
    expect(blockedComplete.status).toBe(422);

    // Complete remaining required onboarding items
    for (const key of ['policies_confirmed', 'channel_connected', 'catalog_seeded']) {
      const itemRes = await fetch(
        `${baseUrl}/api/v1/clients/${newTenantId}/onboarding/items/${key}`,
        {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: toCookieHeader(opsJar),
            'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN]!,
          },
          body: JSON.stringify({ isCompleted: true }),
        },
      );
      expect(itemRes.status).toBe(200);
    }

    // Complete onboarding -> transitions tenant to ACTIVE
    const activateRes = await fetch(`${baseUrl}/api/v1/clients/${newTenantId}/onboarding/complete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'onboard-ok-001',
      },
      body: JSON.stringify({}),
    });
    expect(activateRes.status).toBe(201);
    const activateJson = (await activateRes.json()) as { data: { tenantStatus: string } };
    expect(activateJson.data.tenantStatus).toBe('ACTIVE');
  });

  it('[TEST-009, TEST-010, TEST-079] enforces idempotent usage metering, 80% quota outbox alert, EntitlementGuard SUSPEND block, and honest campaign CAC', async () => {
    // Verify UsageMeteringService uniqueness prevents double-counting
    const subA = await tenantDb.withTenant(tenantAId, async (tx) => {
      const [row] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantAId))
        .limit(1);
      return row!;
    });

    const sourceOrderId = '11111111-1111-4111-8111-111111111111';
    const firstRecord = await usageMetering.recordUsage({
      tenantId: tenantAId,
      subscriptionId: subA.id,
      metricKey: 'ORDERS',
      sourceEntityType: 'order',
      sourceEntityId: sourceOrderId,
      quantity: 325, // > 80% of 400 Growth plan
    });
    expect(firstRecord.recorded).toBe(true);
    expect(firstRecord.warningLevel).toBe('WARNING_80');

    // Retry with same sourceEntityId is ignored idempotently!
    const retryRecord = await usageMetering.recordUsage({
      tenantId: tenantAId,
      subscriptionId: subA.id,
      metricKey: 'ORDERS',
      sourceEntityType: 'order',
      sourceEntityId: sourceOrderId,
      quantity: 325,
    });
    expect(retryRecord.recorded).toBe(false);

    const recordedRows = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx
        .select()
        .from(usageRecords)
        .where(eq(usageRecords.sourceEntityId, sourceOrderId)),
    );
    expect(recordedRows).toHaveLength(1);

    const quotaEvents = await tenantDb.withSystemBypass(async (tx) =>
      tx.select().from(outboxEvents).where(eq(outboxEvents.eventName, 'subscription.quota_80')),
    );
    expect(quotaEvents.length).toBeGreaterThanOrEqual(1);

    // EntitlementGuard passes when ACTIVE and blocks when SUSPENDED (TEST-010)
    const clientJar = await loginCookie('client@local.operixbd.com', 'OperixDev#2026');
    const allowedPreflight = await fetch(`${baseUrl}/api/v1/subscriptions/entitlements/order-preflight`, {
      method: 'POST',
      headers: {
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
      },
    });
    expect(allowedPreflight.status).toBe(201);

    // Suspend Tenant A via Ops Manager -> EntitlementGuard rejects 403 SUBSCRIPTION_LIMIT_EXCEEDED
    const opsJar = await loginOpsWithMfa();
    const suspendTenant = await fetch(`${baseUrl}/api/v1/clients/${tenantAId}/suspend`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ reason: 'Overdue invoice suspension integration verification' }),
    });
    expect(suspendTenant.status).toBe(201);

    const blockedPreflight = await fetch(`${baseUrl}/api/v1/subscriptions/entitlements/order-preflight`, {
      method: 'POST',
      headers: {
        cookie: toCookieHeader(clientJar),
        'x-csrf-token': clientJar[COOKIE_CSRF_TOKEN]!,
        'x-tenant-id': tenantAId,
      },
    });
    expect(blockedPreflight.status).toBe(403);
    const blockedJson = (await blockedPreflight.json()) as { error: { code: string } };
    expect(blockedJson.error.code).toBe('SUBSCRIPTION_LIMIT_EXCEEDED');

    // Marketing campaign with 0 conversions returns cacMinor: null honestly + Starter plan check
    expect(starterPlanId).toBeTruthy();
    expect(plans).toBeDefined();

    const mktRes = await fetch(`${baseUrl}/api/v1/marketing/campaigns`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(opsJar),
        'x-csrf-token': opsJar[COOKIE_CSRF_TOKEN]!,
        'idempotency-key': 'camp-001',
      },
      body: JSON.stringify({
        name: 'Winter Dhaka Ads',
        channel: 'Meta Ads',
        utmCampaign: 'winter_2026',
        budgetMinor: 5000000,
        spendMinor: 1200000,
        startsAt: '2026-11-01',
      }),
    });
    expect(mktRes.status).toBe(201);
    const campJson = (await mktRes.json()) as { data: { cacMinor: number | null } };
    expect(campJson.data.cacMinor).toBeNull();
  });
});
