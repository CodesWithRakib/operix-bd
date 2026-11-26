import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  COOKIE_CSRF_TOKEN,
  HEADER_TENANT_ID,
} from '@operix/config';
import { and, desc, eq } from 'drizzle-orm';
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
import { seedPhase12AutomationKnowledge } from '../../core/database/seeds/phase12-automation-knowledge.seed.js';
import { seedPhase13WorkforceTasks } from '../../core/database/seeds/phase13-workforce-tasks.seed.js';
import { seedRbacCatalog } from '../../core/database/seeds/rbac.seed.js';

function resolvePhase13TestDbUrls(): { migratorUrl: string; appUrl: string } {
  const base =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5435/operix_bd_test';

  const migrator = new URL(base);
  migrator.pathname = '/operix_bd_phase13_test';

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

describe('Phase 13 Workforce & Operational Tasks Integration Tests (TEST-051, TEST-052, Handover & Audit)', () => {
  const { migratorUrl, appUrl } = resolvePhase13TestDbUrls();

  let migratorPool: Pool;
  let app: INestApplication;
  let baseUrl: string;
  let tenantAId = '';
  let tenantBId = '';

  beforeAll(async () => {
    await ensureDatabase(migratorUrl);
    await runMigrations(migratorUrl);
    await seedRbacCatalog(migratorUrl);
    await seedPhase04Reference(migratorUrl);
    const tenants = await seedDevTenants(migratorUrl);
    tenantAId = tenants.tenantAId;
    tenantBId = tenants.tenantBId;
    await seedDevAuthUsers(migratorUrl);
    await seedPhase12AutomationKnowledge(migratorUrl);
    await seedPhase13WorkforceTasks(migratorUrl);

    process.env.DATABASE_URL = appUrl;
    process.env.DATABASE_MIGRATOR_URL = migratorUrl;
    process.env.NODE_ENV = 'development';
    process.env.JWT_ACCESS_SECRET = 'phase13-jwt-access-secret-min-32-chars-ok';
    process.env.JWT_REFRESH_SECRET = 'phase13-jwt-refresh-secret-min-32-chars-ok';
    process.env.PII_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');

    migratorPool = new Pool({ connectionString: migratorUrl, max: 5 });

    // Ensure idempotent re-runs on operix_bd_phase13_test across MFA & fixed test dates
    const resetDb = drizzle(migratorPool, { schema });
    const [opsRow] = await resetDb
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, 'ops@local.operixbd.com'))
      .limit(1);
    if (opsRow) {
      await resetDb.delete(schema.mfaMethods).where(eq(schema.mfaMethods.userId, opsRow.id));
    }
    await resetDb
      .delete(schema.attendanceRecords)
      .where(eq(schema.attendanceRecords.workDate, '2026-11-28'));
    await resetDb
      .delete(schema.leaveRequests)
      .where(eq(schema.leaveRequests.startDate, '2026-12-20'));
    await resetDb
      .delete(schema.employeeShifts)
      .where(eq(schema.employeeShifts.shiftDate, '2026-11-29'));

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  afterAll(async () => {
    if (app) await app.close();
    if (migratorPool) await migratorPool.end();
  });

  const mfaBackupCodesByEmail = new Map<string, string[]>();
  const mfaSecretByEmail = new Map<string, string>();

  async function loginUser(
    email: string,
    password: string,
  ): Promise<CookieJar> {
    let jar: CookieJar = {};
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    jar = mergeCookies(jar, loginRes);
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as {
      data: { mfaRequired?: boolean; mfaEnrollmentRequired?: boolean; mfaToken?: string };
    };

    if (loginJson.data.mfaEnrollmentRequired) {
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
      mfaSecretByEmail.set(email, setupJson.data.manualKey);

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

    if (loginJson.data.mfaRequired && loginJson.data.mfaToken) {
      const secret = mfaSecretByEmail.get(email);
      const code = secret
        ? new OTPAuth.TOTP({
            issuer: 'Operix BD',
            label: email,
            algorithm: 'SHA1',
            digits: 6,
            period: 30,
            secret: OTPAuth.Secret.fromBase32(secret),
          }).generate()
        : (mfaBackupCodesByEmail.get(email) ?? []).shift();
      expect(code).toBeTruthy();

      const verifyRes = await fetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mfaToken: loginJson.data.mfaToken, code }),
      });
      expect(verifyRes.status).toBe(200);
      return mergeCookies(jar, verifyRes);
    }

    return jar;
  }

  async function apiReq<T = unknown>(
    jar: CookieJar,
    method: string,
    path: string,
    body?: unknown,
    tenantId?: string | null,
  ): Promise<{ status: number; json: T; headers: Headers }> {
    const headers: Record<string, string> = {
      cookie: toCookieHeader(jar),
      'x-csrf-token': jar[COOKIE_CSRF_TOKEN] ?? '',
    };
    if (tenantId) headers[HEADER_TENANT_ID] = tenantId;
    if (body !== undefined) headers['content-type'] = 'application/json';

    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as T;
    return { status: res.status, json, headers: res.headers };
  }

  it('TEST-051: inviting, assigning, terminating employee immediately revokes session (401) & returns open tasks', async () => {
    const opsJar = await loginUser('ops@local.operixbd.com', 'OperixDev#2026');
    const suffix = randomUUID().slice(0, 6);
    const inviteEmail = `hire.${suffix}@local.operixbd.com`;

    // 1. Create employee invite
    const createEmpRes = await apiReq<{
      data: {
        employee: { id: string; userId: string; employmentStatus: string };
        invitationToken: string | null;
      };
    }>(opsJar, 'POST', '/employees', {
      email: inviteEmail,
      fullName: 'Nadia Rahman (New Exec)',
      phone: '01799001122',
      employeeCode: `OPX-P13-${suffix}`,
      department: 'Operations',
      jobTitle: 'Operations Executive',
      roleCode: 'OPERATIONS_EXECUTIVE',
      joinedOn: '2026-11-26',
    });
    expect(createEmpRes.status).toBe(201);
    const empId = createEmpRes.json.data.employee.id;
    const empUserId = createEmpRes.json.data.employee.userId;
    const inviteToken = createEmpRes.json.data.invitationToken;
    expect(inviteToken).toBeTruthy();

    // 2. New employee accepts invitation
    const acceptRes = await fetch(`${baseUrl}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: inviteToken,
        fullName: 'Nadia Rahman (New Exec)',
        password: 'OperixStaff#2026!',
      }),
    });
    expect(acceptRes.status).toBe(200);

    // 3. Assign new employee to Tenant A only
    const assignClientRes = await apiReq(opsJar, 'PUT', `/employees/${empId}/client-assignments`, {
      assignments: [{ tenantId: tenantAId, assignmentRole: 'OPERATIONS_EXECUTIVE' }],
    });
    expect(assignClientRes.status).toBe(200);

    // 4. Create an open operational task assigned to Nadia on Tenant A
    const createTaskRes = await apiReq<{ data: { id: string } }>(
      opsJar,
      'POST',
      '/tasks',
      {
        title: `Follow up urgent parcel for ${suffix}`,
        taskType: 'COURIER_RECONCILE',
        priority: 'HIGH',
        assignedUserId: empUserId,
      },
      tenantAId,
    );
    expect(createTaskRes.status).toBe(201);
    const taskId = createTaskRes.json.data.id;

    // 5. Log in as Nadia and verify access to Tenant A works (and Tenant B fails 403)
    const nadiaJar = await loginUser(inviteEmail, 'OperixStaff#2026!');
    const nadiaTasksA = await apiReq(nadiaJar, 'GET', '/tasks', undefined, tenantAId);
    expect(nadiaTasksA.status).toBe(200);

    const nadiaTasksB = await apiReq<{ error: { code: string } }>(
      nadiaJar,
      'GET',
      '/tasks',
      undefined,
      tenantBId,
    );
    expect(nadiaTasksB.status).toBe(403);
    expect(nadiaTasksB.json.error.code).toBe('TENANT_SCOPE_VIOLATION');

    // 6. Ops Manager terminates Nadia -> immediate session revocation + open tasks impact returned
    const terminateRes = await apiReq<{
      data: {
        employee: { employmentStatus: string };
        openTasksToReassign: {
          sessionsRevokedCount: number;
          openTasksCount: number;
          openTasks: Array<{ id: string }>;
        };
      };
    }>(opsJar, 'PATCH', `/employees/${empId}`, {
      employmentStatus: 'TERMINATED',
    });
    expect(terminateRes.status).toBe(200);
    expect(terminateRes.json.data.employee.employmentStatus).toBe('TERMINATED');
    expect(terminateRes.json.data.openTasksToReassign.sessionsRevokedCount).toBeGreaterThanOrEqual(1);
    expect(terminateRes.json.data.openTasksToReassign.openTasksCount).toBeGreaterThanOrEqual(1);
    expect(terminateRes.json.data.openTasksToReassign.openTasks.some((t) => t.id === taskId)).toBe(
      true,
    );

    // 7. Nadia's existing valid JWT session is rejected IMMEDIATELY with 401 on very next request
    const blockedRes = await apiReq<{ error: { code: string } }>(
      nadiaJar,
      'GET',
      '/tasks',
      undefined,
      tenantAId,
    );
    expect(blockedRes.status).toBe(401);
    expect(blockedRes.json.error.code).toBe('SESSION_EXPIRED');
  });

  it('TEST-052: enforces Client Portal 403 boundary on Workforce/Tasks & validates team_client_assignments scope', async () => {
    const clientJar = await loginUser('client@local.operixbd.com', 'OperixDev#2026');

    for (const path of ['/employees', '/teams', '/shifts', '/attendance', '/leaves', '/tasks']) {
      const res = await apiReq<{ error: { code: string } }>(clientJar, 'GET', path);
      expect(res.status).toBe(403);
      expect(res.json.error.code).toBe('PERMISSION_DENIED');
    }

    // Team Lead (lead@local.operixbd.com) has team_client_assignments to Tenant A via Dhaka Operations Desk
    const leadJar = await loginUser('lead@local.operixbd.com', 'OperixDev#2026');
    const leadTasksA = await apiReq(leadJar, 'GET', '/tasks', undefined, tenantAId);
    expect(leadTasksA.status).toBe(200);

    const leadTasksB = await apiReq<{ error: { code: string } }>(
      leadJar,
      'GET',
      '/tasks',
      undefined,
      tenantBId,
    );
    expect(leadTasksB.status).toBe(403);
    expect(leadTasksB.json.error.code).toBe('TENANT_SCOPE_VIOLATION');
  });

  it('enforces audited attendance correction (422 without reason), leave self-approval block (403), and shift handover reassignment', async () => {
    const opsJar = await loginUser('ops@local.operixbd.com', 'OperixDev#2026');
    const execJar = await loginUser('exec@local.operixbd.com', 'OperixDev#2026');
    const leadJar = await loginUser('lead@local.operixbd.com', 'OperixDev#2026');

    // 1. Exec clocks in -> Manager fails 422 without valid correctionReason -> succeeds with valid reason + audit_logs
    const clockInRes = await apiReq<{ data: { id: string } }>(
      execJar,
      'POST',
      '/attendance/clock-in',
      {
        workDate: '2026-11-28',
      },
      tenantAId,
    );
    expect(clockInRes.status).toBe(201);
    const attId = clockInRes.json.data.id;

    const badCorrectRes = await apiReq(opsJar, 'PATCH', `/attendance/${attId}`, {
      correctionReason: 'ok',
    });
    expect(badCorrectRes.status).toBe(422);

    const goodCorrectRes = await apiReq<{ data: { status: string; correctionReason: string } }>(
      opsJar,
      'PATCH',
      `/attendance/${attId}`,
      {
        status: 'ADJUSTED',
        correctionReason: 'Verified manual biometric clock-in timestamp',
      },
    );
    expect(goodCorrectRes.status).toBe(200);
    expect(goodCorrectRes.json.data.status).toBe('ADJUSTED');

    const db = drizzle(migratorPool, { schema });
    const [auditRow] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.action, 'workforce.attendance_corrected'),
          eq(schema.auditLogs.entityId, attId),
        ),
      )
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(1);
    expect(auditRow).toBeTruthy();

    // 2. Ops Manager submits leave and attempts self-approval -> blocked 403
    const opsLeaveRes = await apiReq<{ data: { id: string } }>(opsJar, 'POST', '/leaves', {
      leaveType: 'ANNUAL',
      startDate: '2026-12-20',
      endDate: '2026-12-21',
      reason: 'Scheduled personal leave in late December',
    });
    expect(opsLeaveRes.status).toBe(201);

    const selfApproveRes = await apiReq(
      opsJar,
      'POST',
      `/leaves/${opsLeaveRes.json.data.id}/decide`,
      { decision: 'APPROVED' },
    );
    expect(selfApproveRes.status).toBe(403);

    // 3. Exec shift handover reassigns open task cleanly to Team Lead
    const [leadMe] = await db
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.employeeCode, 'OPX-EMP-005'))
      .limit(1);
    const [execEmp] = await db
      .select({ id: schema.employees.id, userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.employeeCode, 'OPX-EMP-003'))
      .limit(1);
    expect(leadMe && execEmp).toBeTruthy();

    const handoverTaskRes = await apiReq<{ data: { id: string } }>(
      opsJar,
      'POST',
      '/tasks',
      {
        title: 'Shift handover COD follow-up verification',
        taskType: 'SHIFT_HANDOVER',
        priority: 'URGENT',
        assignedUserId: execEmp!.userId,
      },
      tenantAId,
    );
    expect(handoverTaskRes.status).toBe(201);
    const handoverTaskId = handoverTaskRes.json.data.id;

    const shiftRes = await apiReq<{ data: { id: string } }>(opsJar, 'POST', '/shifts', {
      employeeId: execEmp!.id,
      shiftDate: '2026-11-29',
      startTime: '2026-11-29T03:00:00.000Z',
      endTime: '2026-11-29T11:00:00.000Z',
    });
    expect(shiftRes.status).toBe(201);

    const handoverRes = await apiReq<{
      data: {
        shift: { status: string; handoverNotes: string };
        reassignedTasksCount: number;
      };
    }>(
      execJar,
      'POST',
      `/shifts/${shiftRes.json.data.id}/handover`,
      {
        handoverNotes: 'Handing over urgent Mirpur COD verification task to night shift lead.',
        reassignToUserId: leadMe!.userId,
        taskIds: [handoverTaskId],
      },
      tenantAId,
    );
    expect(handoverRes.status).toBe(201);
    expect(handoverRes.json.data.shift.status).toBe('COMPLETED');
    expect(handoverRes.json.data.reassignedTasksCount).toBe(1);

    const leadTaskDetail = await apiReq<{ data: { assignedUserId: string } }>(
      leadJar,
      'GET',
      `/tasks/${handoverTaskId}`,
      undefined,
      tenantAId,
    );
    expect(leadTaskDetail.status).toBe(200);
    expect(leadTaskDetail.json.data.assignedUserId).toBe(leadMe!.userId);
  });
});
