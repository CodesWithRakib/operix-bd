import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Body, Controller, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';
import { Public } from '../../modules/access-control/auth.decorators.js';
import { AuditService } from '../audit/audit.module.js';
import { Idempotent } from '../idempotency/idempotency.module.js';
import { OutboxService } from '../outbox/outbox.module.js';
import { RedisService } from '../redis/redis.module.js';
import { HealthService } from '../../modules/health/health.service.js';
import { runMigrations } from './migrate.js';
import { auditLogs, outboxEvents, securityEvents, tenantHolidays, tenantSettings } from './schema/index.js';
import { seedDevTenants } from './seeds/dev-tenants.seed.js';
import { TenantDbService } from './tenant-db.service.js';

function resolveVerifyRlsSqlPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '../../../../../scripts/security/verify-rls.sql');
}

function buildOperixAppUrl(migratorUrl: string): string {
  const parsed = new URL(migratorUrl);
  parsed.username = 'operix_app';
  parsed.password = 'operix_dev_pass';
  return parsed.toString();
}

@Public()
@Controller('test-phase02')
class Phase02IdempotentTestController {
  executions = 0;

  @Post('orders')
  @Idempotent()
  createOrder(@Body() body: { sku: string; qty: number }) {
    this.executions += 1;
    return {
      accepted: true,
      sku: body.sku,
      qty: body.qty,
      executionNumber: this.executions,
    };
  }
}

describe('Phase 02 PostgreSQL RLS, Audit Immutability, Idempotency & Outbox Integration', () => {
  const migratorUrl =
    process.env.TEST_PG_MIGRATOR_URL ??
    process.env.DATABASE_MIGRATOR_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5433/operix_bd_test';
  const appUrl = process.env.TEST_PG_APP_URL ?? buildOperixAppUrl(migratorUrl);

  let prevDbUrl: string | undefined;
  let prevMigratorUrl: string | undefined;
  let prevNodeEnv: string | undefined;

  let app: INestApplication;
  let baseUrl = '';
  let tenantDb: TenantDbService;
  let auditService: AuditService;
  let outboxService: OutboxService;
  let redisService: RedisService;
  let healthService: HealthService;
  let testController: Phase02IdempotentTestController;
  let migratorPool: Pool;
  let rawAppPool: Pool;
  let tenantAId = '';
  let tenantBId = '';

  beforeAll(async () => {
    migratorPool = new Pool({ connectionString: migratorUrl, max: 4 });
    await migratorPool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
    );

    await runMigrations(migratorUrl);
    const seeded = await seedDevTenants(migratorUrl);
    tenantAId = seeded.tenantAId;
    tenantBId = seeded.tenantBId;

    rawAppPool = new Pool({ connectionString: appUrl, max: 4 });

    prevDbUrl = process.env.DATABASE_URL;
    prevMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
    prevNodeEnv = Reflect.get(process.env, 'NODE_ENV') as string | undefined;

    Reflect.set(process.env, 'NODE_ENV', 'test');
    Reflect.set(process.env, 'DATABASE_URL', appUrl);
    Reflect.set(process.env, 'DATABASE_MIGRATOR_URL', migratorUrl);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [Phase02IdempotentTestController],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    configureApiApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();

    tenantDb = app.get(TenantDbService);
    auditService = app.get(AuditService);
    outboxService = app.get(OutboxService);
    redisService = app.get(RedisService);
    healthService = app.get(HealthService);
    testController = app.get(Phase02IdempotentTestController);
  }, 20000);

  afterAll(async () => {
    await app?.close();
    await rawAppPool?.end();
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

  it('passes scripts/security/verify-rls.sql with 0 unguarded tenant tables and confirms operix_app is non-superuser', async () => {
    const verifySql = readFileSync(resolveVerifyRlsSqlPath(), 'utf8');
    const rlsViolations = await migratorPool.query(verifySql);
    expect(rlsViolations.rows).toEqual([]);

    const roleCheck = await migratorPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'operix_app'`,
    );
    expect(roleCheck.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('blocks dev tenant seeding if NODE_ENV=production', async () => {
    const current = Reflect.get(process.env, 'NODE_ENV') as string | undefined;
    Reflect.set(process.env, 'NODE_ENV', 'production');
    try {
      await expect(seedDevTenants(migratorUrl)).rejects.toThrow(/never run in production/i);
    } finally {
      if (current === undefined) {
        Reflect.deleteProperty(process.env, 'NODE_ENV');
      } else {
        Reflect.set(process.env, 'NODE_ENV', current);
      }
    }
  });

  it('enforces PostgreSQL FORCE RLS tenant isolation for operix_app (TEST-121)', async () => {
    // 1. Default-deny when no app.current_tenant_id GUC is set
    const unscoped = await rawAppPool.query('SELECT id FROM tenant_settings');
    expect(unscoped.rows).toHaveLength(0);

    // 2. withTenant(tenantA) sees only Tenant A rows, never Tenant B rows
    const rowsA = await tenantDb.withTenant(tenantAId, async (tx) => tx.select().from(tenantSettings));
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0]?.tenantId).toBe(tenantAId);

    const crossRead = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantBId)),
    );
    expect(crossRead).toHaveLength(0);

    // 3. Cross-tenant INSERT with Tenant B's ID inside Tenant A session must throw RLS 42501
    await expect(
      tenantDb.withTenant(tenantAId, async (tx) =>
        tx.insert(tenantHolidays).values({
          tenantId: tenantBId,
          holidayDate: '2026-03-26',
          name: 'Cross-Tenant Tamper Attempt',
        }),
      ),
    ).rejects.toThrow();

    // 4. Invalid UUID format is rejected before opening a transaction
    await expect(tenantDb.withTenant('not-a-uuid', async () => null)).rejects.toThrow(/Invalid tenant/i);
  });

  it('enforces append-only immutability and dual-scope RLS on audit_logs & security_events (TEST-105)', async () => {
    await tenantDb.withTenant(tenantAId, async (tx) => {
      await auditService.record(tx, {
        tenantId: tenantAId,
        actorType: 'USER',
        action: 'ORDER_TEST_CREATED',
        entityType: 'order',
        afterData: {
          orderNumber: 'OPX-2026-000001',
          accessToken: 'raw-secret-token',
          passwordHash: 'secret-hash',
        },
      });
    });

    await tenantDb.withPlatformScope(async (tx) => {
      await auditService.record(tx, {
        tenantId: null,
        actorType: 'SYSTEM_WORKER',
        action: 'PLATFORM_MAINTENANCE_RUN',
        entityType: 'platform',
        afterData: { status: 'OK' },
      });
    });

    await tenantDb.withSystemBypass(async (tx) => {
      await tx.insert(securityEvents).values({
        tenantId: tenantAId,
        eventType: 'LOGIN_LOCKOUT',
        severity: 'MEDIUM',
        details: { attempts: 5 },
      });
    });

    // Tenant scope sees Tenant A logs (and redacted secrets), never platform logs
    const tenantAuditRows = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx.select().from(auditLogs).where(eq(auditLogs.action, 'ORDER_TEST_CREATED')),
    );
    expect(tenantAuditRows).toHaveLength(1);
    expect(tenantAuditRows[0]?.afterData).toEqual({
      orderNumber: 'OPX-2026-000001',
      accessToken: '[REDACTED]',
      passwordHash: '[REDACTED]',
    });

    const tenantSeesPlatform = await tenantDb.withTenant(tenantAId, async (tx) =>
      tx.select().from(auditLogs).where(sql`${auditLogs.tenantId} IS NULL`),
    );
    expect(tenantSeesPlatform).toHaveLength(0);

    // Platform scope sees platform logs, never Tenant A logs
    const platformRows = await tenantDb.withPlatformScope(async (tx) =>
      tx.select().from(auditLogs),
    );
    expect(platformRows.some((r) => r.action === 'PLATFORM_MAINTENANCE_RUN')).toBe(true);
    expect(platformRows.some((r) => r.tenantId !== null)).toBe(false);

    // Non-superuser operix_app cannot UPDATE or DELETE audit_logs or security_events
    await expect(
      rawAppPool.query(`UPDATE audit_logs SET action = 'TAMPERED'`),
    ).rejects.toThrow(/permission denied/i);
    await expect(rawAppPool.query(`DELETE FROM audit_logs`)).rejects.toThrow(/permission denied/i);
    await expect(
      rawAppPool.query(`UPDATE security_events SET severity = 'LOW'`),
    ).rejects.toThrow(/permission denied/i);
    await expect(rawAppPool.query(`DELETE FROM security_events`)).rejects.toThrow(
      /permission denied/i,
    );
  });

  it('enforces Idempotency-Key requirement, deterministic replay, and 409 payload conflict detection', async () => {
    testController.executions = 0;

    // 1. Missing Idempotency-Key -> 422 VALIDATION_ERROR
    const missingKeyRes = await fetch(`${baseUrl}/api/v1/test-phase02/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': tenantAId },
      body: JSON.stringify({ sku: 'PANJABI-01', qty: 1 }),
    });
    expect(missingKeyRes.status).toBe(422);

    // 2. Initial idempotent POST -> 201, executes handler once
    const firstRes = await fetch(`${baseUrl}/api/v1/test-phase02/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': tenantAId,
        'idempotency-key': 'idem-key-001',
      },
      body: JSON.stringify({ sku: 'PANJABI-01', qty: 2 }),
    });
    expect(firstRes.status).toBe(201);
    const firstJson = (await firstRes.json()) as {
      success: boolean;
      data: { accepted: boolean; sku: string; qty: number; executionNumber: number };
    };
    expect(firstJson.success).toBe(true);
    expect(firstJson.data).toEqual({
      accepted: true,
      sku: 'PANJABI-01',
      qty: 2,
      executionNumber: 1,
    });
    expect(testController.executions).toBe(1);

    // 3. Exact retry -> replays cached payload without re-executing handler
    const replayRes = await fetch(`${baseUrl}/api/v1/test-phase02/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': tenantAId,
        'idempotency-key': 'idem-key-001',
      },
      body: JSON.stringify({ sku: 'PANJABI-01', qty: 2 }),
    });
    expect(replayRes.status).toBe(201);
    const replayJson = (await replayRes.json()) as typeof firstJson;
    expect(replayJson.data).toEqual(firstJson.data);
    expect(testController.executions).toBe(1);

    // 4. Same key with different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await fetch(`${baseUrl}/api/v1/test-phase02/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': tenantAId,
        'idempotency-key': 'idem-key-001',
      },
      body: JSON.stringify({ sku: 'PANJABI-01', qty: 9 }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictJson = (await conflictRes.json()) as { error: { code: string } };
    expect(conflictJson.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(testController.executions).toBe(1);
  });

  it('writes transactional outbox events and survives Redis unavailability without dropping PENDING rows', async () => {
    const aggregateId = '33333333-3333-4333-8333-333333333333';
    const eventId = await tenantDb.withTenant(tenantAId, async (tx) =>
      outboxService.writeInTx(tx, {
        tenantId: tenantAId,
        aggregateType: 'order',
        aggregateId,
        eventName: 'order.created',
        queueName: 'orders-dispatch',
        payload: { orderNumber: 'OPX-2026-000099' },
      }),
    );

    await expect(outboxService.notifyRelayBestEffort(eventId)).resolves.toBeUndefined();

    const pending = await outboxService.fetchPendingBatch(tenantDb, 20);
    const row = pending.find((item) => item.id === eventId);
    expect(row).toBeDefined();
    expect(row?.status).toBe('PENDING');

    const readiness = await healthService.getReady();
    expect(readiness.payload.checks.database).toBe('UP');

    // Clean up pending row created in test
    await tenantDb.withSystemBypass(async (tx) => {
      await tx.delete(outboxEvents).where(eq(outboxEvents.id, eventId));
    });

    // If Redis is reachable (e.g. CI or Docker up), verify distributed lock semantics
    if (await redisService.ensureConnected()) {
      const token = await redisService.acquireLock('operix:lock:test-phase02', 5000);
      expect(token).not.toBeNull();
      const contended = await redisService.acquireLock('operix:lock:test-phase02', 5000);
      expect(contended).toBeNull();
      if (token) {
        await redisService.releaseLock('operix:lock:test-phase02', token);
      }
    }
  });
});
