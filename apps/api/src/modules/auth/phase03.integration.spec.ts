import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { COOKIE_ACCESS_TOKEN, COOKIE_CSRF_TOKEN, COOKIE_REFRESH_TOKEN } from '@operix/config';
import { desc, eq } from 'drizzle-orm';
import * as OTPAuth from 'otpauth';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { runMigrations } from '../../core/database/migrate.js';
import { roles, securityEvents } from '../../core/database/schema/index.js';
import { seedDevAuthUsers } from '../../core/database/seeds/dev-auth.seed.js';
import { seedDevTenants } from '../../core/database/seeds/dev-tenants.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { AuthService } from './auth.service.js';

function resolveAuthTestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5433/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_auth_test';

  const app = new URL(migrator.toString());
  app.username = 'operix_app';
  app.password = 'operix_dev_pass';

  return { migratorUrl: migrator.toString(), appUrl: app.toString() };
}

async function ensureAuthTestDatabase(migratorUrl: string): Promise<void> {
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

describe('Phase 03 Auth, MFA, Refresh Rotation, Session Revocation & RBAC Integration', () => {
  const { migratorUrl, appUrl } = resolveAuthTestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let baseUrl = '';
  let authService: AuthService;
  let mailerService: MailerService;
  let tenantDb: TenantDbService;
  let tenantAId = '';
  let tenantBId = '';
  let execUserId = '';
  let ownerBackupCodes: string[] = [];

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeAll(async () => {
    await ensureAuthTestDatabase(migratorUrl);
    migratorPool = new Pool({ connectionString: migratorUrl, max: 3 });
    await migratorPool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );

    await runMigrations(migratorUrl);
    const seededTenants = await seedDevTenants(migratorUrl);
    tenantAId = seededTenants.tenantAId;
    tenantBId = seededTenants.tenantBId;

    await seedRbacCatalog(migratorUrl);
    const seededAuth = await seedDevAuthUsers(migratorUrl);
    execUserId = seededAuth.execUserId;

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

    authService = app.get(AuthService);
    mailerService = app.get(MailerService);
    tenantDb = app.get(TenantDbService);
  }, 90000);

  afterAll(async () => {
    await app?.close();
    await migratorPool?.end();

    if (prevDbUrl === undefined) {
      Reflect.deleteProperty(process.env, 'DATABASE_URL');
    } else {
      Reflect.set(process.env, 'DATABASE_URL', prevDbUrl);
    }
    if (prevMigratorUrl === undefined) {
      Reflect.deleteProperty(process.env, 'DATABASE_MIGRATOR_URL');
    } else {
      Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', prevMigratorUrl);
    }
    if (prevNodeEnv === undefined) {
      Reflect.deleteProperty(process.env, 'NODE_ENV');
    } else {
      Reflect.set(process.env, 'NODE_ENV', prevNodeEnv);
    }
  });

  async function loginJar(email: string, password: string): Promise<{
    res: Response;
    json: {
      success: boolean;
      data: {
        mfaRequired: boolean;
        mfaEnrollmentRequired: boolean;
        mfaToken?: string;
        user: { id: string; email: string };
      };
    };
    jar: CookieJar;
  }> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const jar = mergeCookies({}, res);
    const json = (await res.json()) as {
      success: boolean;
      data: {
        mfaRequired: boolean;
        mfaEnrollmentRequired: boolean;
        mfaToken?: string;
        user: { id: string; email: string };
      };
    };
    return { res, json, jar };
  }

  it('rejects unauthenticated access to protected endpoints with 401 AUTHENTICATION_REQUIRED', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('AUTHENTICATION_REQUIRED');
  });

  it('enforces mandatory TOTP enrollment on PLATFORM_OWNER, enforces CSRF guard, and challenges subsequent logins (TEST-107)', async () => {
    const { res, json, jar: initialJar } = await loginJar(
      'owner@local.operixbd.com',
      'OperixDev#2026',
    );
    expect(res.status).toBe(200);
    expect(json.data.mfaRequired).toBe(true);
    expect(json.data.mfaEnrollmentRequired).toBe(true);
    expect(initialJar[COOKIE_ACCESS_TOKEN]).toBeTruthy();
    expect(initialJar[COOKIE_CSRF_TOKEN]).toBeTruthy();

    // Calling /admin/users prior to MFA enrollment must fail with 403 MFA_REQUIRED
    const blockedAdminRes = await fetch(`${baseUrl}/api/v1/admin/users`, {
      headers: { cookie: toCookieHeader(initialJar) },
    });
    expect(blockedAdminRes.status).toBe(403);
    const blockedAdminJson = (await blockedAdminRes.json()) as { error: { code: string } };
    expect(blockedAdminJson.error.code).toBe('MFA_REQUIRED');

    // Cookie-authenticated POST without X-CSRF-Token must fail 403
    const missingCsrfRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
      method: 'POST',
      headers: { cookie: toCookieHeader(initialJar) },
    });
    expect(missingCsrfRes.status).toBe(403);

    // Setup MFA with CSRF header
    const setupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
      method: 'POST',
      headers: {
        cookie: toCookieHeader(initialJar),
        'x-csrf-token': initialJar[COOKIE_CSRF_TOKEN]!,
      },
    });
    expect(setupRes.status).toBe(200);
    const setupJson = (await setupRes.json()) as {
      data: { manualKey: string; backupCodes: string[] };
    };
    expect(setupJson.data.backupCodes).toHaveLength(8);
    ownerBackupCodes = setupJson.data.backupCodes;

    // Generate valid TOTP code and enable MFA
    const code = new OTPAuth.TOTP({
      issuer: 'Operix BD',
      label: 'owner@local.operixbd.com',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(setupJson.data.manualKey),
    }).generate();

    const enableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enable`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(initialJar),
        'x-csrf-token': initialJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ code }),
    });
    expect(enableRes.status).toBe(200);
    const verifiedJar = mergeCookies(initialJar, enableRes);

    // Now /admin/users and /access-control/roles succeed cleanly!
    const adminRes = await fetch(`${baseUrl}/api/v1/admin/users`, {
      headers: { cookie: toCookieHeader(verifiedJar) },
    });
    expect(adminRes.status).toBe(200);
    const adminJson = (await adminRes.json()) as {
      data: Array<{ email: string }>;
      meta: { pagination: { total: number } };
    };
    expect(adminJson.meta.pagination.total).toBeGreaterThanOrEqual(3);

    // Subsequent login must now challenge via mfaToken without issuing session cookies yet
    const secondLogin = await loginJar('owner@local.operixbd.com', 'OperixDev#2026');
    expect(secondLogin.json.data.mfaRequired).toBe(true);
    expect(secondLogin.json.data.mfaEnrollmentRequired).toBe(false);
    expect(secondLogin.json.data.mfaToken).toBeTruthy();
    expect(secondLogin.jar[COOKIE_ACCESS_TOKEN]).toBeUndefined();

    // Verify challenge using single-use backup code
    const verifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mfaToken: secondLogin.json.data.mfaToken,
        code: setupJson.data.backupCodes[0],
      }),
    });
    expect(verifyRes.status).toBe(200);
    const postChallengeJar = mergeCookies({}, verifyRes);
    expect(postChallengeJar[COOKIE_ACCESS_TOKEN]).toBeTruthy();
  });

  it('rotates refresh tokens and revokes entire family + session on token reuse attack (TEST-106)', async () => {
    const loginOut = await loginJar('client@local.operixbd.com', 'OperixDev#2026');
    expect(loginOut.res.status).toBe(200);
    const refresh1 = loginOut.jar[COOKIE_REFRESH_TOKEN]!;
    expect(refresh1).toBeTruthy();

    // Valid single-use rotation
    const rotRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { cookie: toCookieHeader(loginOut.jar) },
    });
    expect(rotRes.status).toBe(200);
    const rotJar = mergeCookies(loginOut.jar, rotRes);
    const refresh2 = rotJar[COOKIE_REFRESH_TOKEN]!;
    expect(refresh2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);

    // Reuse attack: replay refresh1
    const reuseRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `${COOKIE_REFRESH_TOKEN}=${encodeURIComponent(refresh1)}` },
    });
    expect(reuseRes.status).toBe(401);

    // Legitimate refresh2 and access token from that family must now BOTH fail!
    const afterReuseRefresh2 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `${COOKIE_REFRESH_TOKEN}=${encodeURIComponent(refresh2)}` },
    });
    expect(afterReuseRefresh2.status).toBe(401);

    const meAfterRevoke = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: toCookieHeader(rotJar) },
    });
    expect(meAfterRevoke.status).toBe(401);

    // Confirm HIGH severity security_events entry logged
    const events = await tenantDb.withSystemBypass(async (tx) =>
      tx
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.eventType, 'REFRESH_TOKEN_REUSE_DETECTED'))
        .orderBy(desc(securityEvents.createdAt))
        .limit(1),
    );
    expect(events[0]?.severity).toBe('HIGH');
  });

  it('immediately blocks revoked sessions, rejects non-admin /admin/users, and enforces tenant isolation on audit logs (TEST-117)', async () => {
    // Login twice as exec
    const sessionA = await loginJar('exec@local.operixbd.com', 'OperixDev#2026');
    const sessionB = await loginJar('exec@local.operixbd.com', 'OperixDev#2026');

    // Non-admin calling /admin/users must get 403 PERMISSION_DENIED
    const deniedAdmin = await fetch(`${baseUrl}/api/v1/admin/users`, {
      headers: { cookie: toCookieHeader(sessionA.jar) },
    });
    expect(deniedAdmin.status).toBe(403);
    const deniedJson = (await deniedAdmin.json()) as { error: { code: string } };
    expect(deniedJson.error.code).toBe('PERMISSION_DENIED');

    // List sessions on B and revoke session A's session ID
    const sessionsRes = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
      headers: { cookie: toCookieHeader(sessionB.jar) },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = (await sessionsRes.json()) as {
      data: Array<{ id: string; isCurrent: boolean }>;
    };
    const nonCurrent = sessionsJson.data.find((s) => !s.isCurrent);
    expect(nonCurrent).toBeDefined();

    const revokeRes = await fetch(`${baseUrl}/api/v1/auth/sessions/${nonCurrent!.id}`, {
      method: 'DELETE',
      headers: {
        cookie: toCookieHeader(sessionB.jar),
        'x-csrf-token': sessionB.jar[COOKIE_CSRF_TOKEN]!,
      },
    });
    expect(revokeRes.status).toBe(200);

    // Revoked session A must fail immediately
    const meA = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: toCookieHeader(sessionA.jar) },
    });
    expect(meA.status).toBe(401);

    // Tenant-scoped audit logs as CLIENT_OWNER
    const clientLogin = await loginJar('client@local.operixbd.com', 'OperixDev#2026');
    const ownAuditRes = await fetch(`${baseUrl}/api/v1/audit-logs?limit=10`, {
      headers: {
        cookie: toCookieHeader(clientLogin.jar),
        'x-tenant-id': tenantAId,
      },
    });
    expect(ownAuditRes.status).toBe(200);
    const ownAuditJson = (await ownAuditRes.json()) as {
      data: Array<{ tenantId: string | null }>;
      meta: { pagination: { type: string } };
    };
    expect(ownAuditJson.meta.pagination.type).toBe('cursor');
    expect(ownAuditJson.data.every((row) => row.tenantId === tenantAId)).toBe(true);

    // Cross-tenant audit query must fail 403 TENANT_SCOPE_VIOLATION
    const crossTenantAudit = await fetch(`${baseUrl}/api/v1/audit-logs`, {
      headers: {
        cookie: toCookieHeader(clientLogin.jar),
        'x-tenant-id': tenantBId,
      },
    });
    expect(crossTenantAudit.status).toBe(403);
    const crossJson = (await crossTenantAudit.json()) as { error: { code: string } };
    expect(crossJson.error.code).toBe('TENANT_SCOPE_VIOLATION');
  });

  it('suspending a user via PATCH /admin/users immediately revokes all active sessions', async () => {
    const execSession = await loginJar('exec@local.operixbd.com', 'OperixDev#2026');
    const meExecBefore = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: toCookieHeader(execSession.jar) },
    });
    expect(meExecBefore.status).toBe(200);

    const ownerChallenge = await loginJar('owner@local.operixbd.com', 'OperixDev#2026');
    const ownerVerifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mfaToken: ownerChallenge.json.data.mfaToken,
        code: ownerBackupCodes[1],
      }),
    });
    expect(ownerVerifyRes.status).toBe(200);
    const ownerJar = mergeCookies({}, ownerVerifyRes);

    const suspendRes = await fetch(`${baseUrl}/api/v1/admin/users/${execUserId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(ownerJar),
        'x-csrf-token': ownerJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ status: 'SUSPENDED' }),
    });
    expect(suspendRes.status).toBe(200);

    const meExecAfter = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: toCookieHeader(execSession.jar) },
    });
    expect(meExecAfter.status).toBe(401);

    // Restore ACTIVE status cleanly
    const reactivateRes = await fetch(`${baseUrl}/api/v1/admin/users/${execUserId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: toCookieHeader(ownerJar),
        'x-csrf-token': ownerJar[COOKIE_CSRF_TOKEN]!,
      },
      body: JSON.stringify({ status: 'ACTIVE' }),
    });
    expect(reactivateRes.status).toBe(200);
  });

  it('handles forgot/reset password and single-use invitation acceptance end-to-end', async () => {
    // Forgot password with non-existent email returns generic 200 accepted
    const unknownForgot = await fetch(`${baseUrl}/api/v1/auth/password/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com' }),
    });
    expect(unknownForgot.status).toBe(200);

    // Forgot password for exec user sends single-use token captured by MailerService in test mode
    const clientBefore = await loginJar('client@local.operixbd.com', 'OperixDev#2026');
    const forgotRes = await fetch(`${baseUrl}/api/v1/auth/password/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'client@local.operixbd.com' }),
    });
    expect(forgotRes.status).toBe(200);

    const emails = mailerService.getRecentSentMessages();
    const resetMail = [...emails].reverse().find((m) => m.to === 'client@local.operixbd.com');
    expect(resetMail).toBeDefined();
    const tokenMatch = /token=([^&\s]+)/.exec(resetMail!.text);
    const resetToken = decodeURIComponent(tokenMatch?.[1] ?? '');
    expect(resetToken.length).toBeGreaterThanOrEqual(16);

    const resetRes = await fetch(`${baseUrl}/api/v1/auth/password/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: resetToken,
        newPassword: 'ClientNewStrong#2026',
      }),
    });
    expect(resetRes.status).toBe(200);

    // Old session revoked upon password reset
    const oldMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: toCookieHeader(clientBefore.jar) },
    });
    expect(oldMe.status).toBe(401);

    // Login succeeds with new password
    const newLogin = await loginJar('client@local.operixbd.com', 'ClientNewStrong#2026');
    expect(newLogin.res.status).toBe(200);

    // Invitation flow
    const [staffRole] = await tenantDb.withSystemBypass(async (tx) =>
      tx.select().from(roles).where(eq(roles.code, 'SUPPORT_AGENT')).limit(1),
    );
    expect(staffRole).toBeDefined();

    const invite = await authService.createInvitationRecord({
      tenantId: null,
      email: 'newagent@local.operixbd.com',
      roleId: staffRole!.id,
      invitationType: 'STAFF',
      invitedBy: newLogin.json.data.user.id,
    });

    const validateRes = await fetch(
      `${baseUrl}/api/v1/auth/invitations/validate?token=${encodeURIComponent(invite.rawToken)}`,
    );
    expect(validateRes.status).toBe(200);

    const acceptRes = await fetch(`${baseUrl}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: invite.rawToken,
        fullName: 'Sadia Afrin',
        password: 'InviteStrongPass#2026',
      }),
    });
    expect(acceptRes.status).toBe(200);

    // Reusing invite token fails 409 DUPLICATE_RESOURCE
    const reuseInvite = await fetch(`${baseUrl}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: invite.rawToken,
        fullName: 'Sadia Afrin',
        password: 'InviteStrongPass#2026',
      }),
    });
    expect(reuseInvite.status).toBe(409);

    // Newly invited agent logs in cleanly
    const agentLogin = await loginJar('newagent@local.operixbd.com', 'InviteStrongPass#2026');
    expect(agentLogin.res.status).toBe(200);
  });
});
