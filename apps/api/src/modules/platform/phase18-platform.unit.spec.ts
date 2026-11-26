import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { FEATURE_FLAG_CACHE_TTL_SECONDS, REDIS_FEATURE_FLAG_PREFIX } from '@operix/config';
import { describe, expect, it, vi } from 'vitest';
import { DomainException } from '../../common/errors/domain.exception.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { FeatureFlagsService } from './feature-flags.service.js';
import { MaintenanceGuard } from './maintenance.guard.js';
import { PlatformHealthService } from './platform-health.service.js';

function createMockPrincipal(overrides: Partial<AuthenticatedPrincipal> = {}): AuthenticatedPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'owner@local.operixbd.com',
    fullName: 'Platform Owner',
    phone: null,
    isPlatformStaff: true,
    sessionId: '22222222-2222-4222-8222-222222222222',
    tokenVersion: 1,
    mfaEnabled: true,
    mfaVerified: true,
    mfaEnrollmentRequired: false,
    activeTenantId: null,
    authTransport: 'cookie',
    roles: [
      {
        roleId: '33333333-3333-4333-8333-333333333333',
        roleCode: 'PLATFORM_OWNER',
        roleName: 'Platform Owner',
        roleCategory: 'PLATFORM',
        tenantId: null,
      },
    ],
    globalPermissions: new Map(),
    tenantPermissions: new Map(),
    effectivePermissions: new Map(),
    ...overrides,
  };
}

describe('Phase 18 Platform Unit Tests (TEST-115, TEST-116, MaintenanceGuard)', () => {
  it('[TEST-115] FeatureFlagsService resolves tenant overrides over global default and caches in Redis', async () => {
    const tenantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tenantB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const redisStore = new Map<string, string>();
    const setMock = vi.fn(async (key: string, val: string) => {
      redisStore.set(key, val);
      return 'OK';
    });
    const getMock = vi.fn(async (key: string) => redisStore.get(key) ?? null);
    const delMock = vi.fn(async (key: string) => {
      redisStore.delete(key);
      return 1;
    });

    const dbSelectLimit = vi.fn().mockResolvedValue([
      {
        defaultEnabled: true,
        tenantOverrides: { [tenantA]: false },
      },
    ]);

    const mockTenantDb = {
      withSystemBypass: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: dbSelectLimit,
              }),
            }),
          }),
        }),
      ),
    };

    const service = new FeatureFlagsService(
      mockTenantDb as never,
      { record: vi.fn() } as never,
      {
        ensureConnected: vi.fn().mockResolvedValue(true),
        client: { get: getMock, set: setMock, del: delMock },
      } as never,
    );

    expect(await service.isEnabled('ai_global_enabled', tenantA)).toBe(false);
    expect(await service.isEnabled('ai_global_enabled', tenantB)).toBe(true);
    expect(await service.isEnabled('ai_global_enabled', null)).toBe(true);

    // DB queried once; subsequent calls served from 30s Redis cache
    expect(dbSelectLimit).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith(
      `${REDIS_FEATURE_FLAG_PREFIX}ai_global_enabled`,
      expect.any(String),
      'EX',
      FEATURE_FLAG_CACHE_TTL_SECONDS,
    );

    await service.invalidateCache('ai_global_enabled');
    expect(delMock).toHaveBeenCalledWith(`${REDIS_FEATURE_FLAG_PREFIX}ai_global_enabled`);
  });

  it('[TEST-116] PlatformHealthService isolates third-party provider DOWN/DEGRADED from core app UP status', async () => {
    const now = new Date();
    const mockHealthService = {
      getReady: vi.fn().mockResolvedValue({
        ready: true,
        payload: {
          status: 'ready',
          timestamp: now.toISOString(),
          checks: { database: 'UP', redis: 'UP' },
        },
      }),
    };
    const mockStorageService = {
      probeBucketHealth: vi.fn().mockResolvedValue('UP'),
    };
    const mockRedisService = {
      ensureConnected: vi.fn().mockResolvedValue(true),
      client: {
        keys: vi.fn().mockResolvedValue([
          'operix:worker:heartbeat:courier-booking',
          'operix:worker:heartbeat:webhook-ingestion',
        ]),
      },
    };

    let selectCount = 0;
    const mockTenantDb = {
      withSystemBypass: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          select: () => ({
            from: () => {
              selectCount += 1;
              if (selectCount === 1) {
                return {
                  orderBy: vi.fn().mockResolvedValue([
                    {
                      id: 'cfg-1',
                      provider: 'PATHAO_COURIER',
                      healthStatus: 'DOWN',
                      configJson: { baseUrl: 'https://api.pathao.example' },
                      lastCheckedAt: now,
                      updatedAt: now,
                    },
                    {
                      id: 'cfg-2',
                      provider: 'META_CLOUD',
                      healthStatus: 'DEGRADED',
                      configJson: { apiVersion: 'v21.0' },
                      lastCheckedAt: now,
                      updatedAt: now,
                    },
                    {
                      id: 'cfg-settings',
                      provider: 'PLATFORM_SETTINGS',
                      healthStatus: 'UP',
                      configJson: { maintenanceMode: false },
                      lastCheckedAt: now,
                      updatedAt: now,
                    },
                  ]),
                };
              }
              if (selectCount === 2) {
                return {
                  where: () => ({
                    groupBy: vi.fn().mockResolvedValue([{ provider: 'PATHAO_COURIER', cnt: 3 }]),
                  }),
                };
              }
              return {
                where: vi.fn().mockResolvedValue([{ cnt: 2 }]),
              };
            },
          }),
        }),
      ),
    };

    const service = new PlatformHealthService(
      mockHealthService as never,
      mockStorageService as never,
      mockRedisService as never,
      mockTenantDb as never,
      { record: vi.fn() } as never,
      { invalidateCache: vi.fn() } as never,
    );

    const composite = await service.getCompositeHealth();
    expect(composite.app.status).toBe('UP');
    expect(composite.app.database).toBe('UP');
    expect(composite.app.redis).toBe('UP');
    expect(composite.app.r2).toBe('UP');
    expect(composite.app.workersActive).toBe(2);
    expect(composite.app.workerNames).toEqual(['courier-booking', 'webhook-ingestion']);
    expect(composite.dlqCount24h).toBe(2);
    expect(composite.providers).toHaveLength(2);
    expect(composite.providers.find((p) => p.provider === 'PATHAO_COURIER')?.healthStatus).toBe(
      'DOWN',
    );
    expect(
      composite.providers.find((p) => p.provider === 'PATHAO_COURIER')?.recentWebhookFailures24h,
    ).toBe(3);
    expect(composite.providers.some((p) => p.provider === 'PLATFORM_SETTINGS')).toBe(false);
  });

  it('MaintenanceGuard blocks non-admin tenant mutations with 503 MAINTENANCE_MODE while allowing reads, admin paths, and platform admins', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const featureFlagsService = {
      isEnabled: vi.fn().mockResolvedValue(true),
    } as unknown as FeatureFlagsService;
    const tenantDb = {
      withSystemBypass: vi.fn().mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: vi.fn().mockResolvedValue([
                  { configJson: { maintenanceMessage: 'Scheduled DB index rebuild (15 min).' } },
                ]),
              }),
            }),
          }),
        }),
      ),
    };

    const guard = new MaintenanceGuard(reflector, featureFlagsService, tenantDb as never);

    const makeCtx = (req: Record<string, unknown>) =>
      ({
        getType: () => 'http',
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => req }),
      }) as unknown as ExecutionContext;

    // 1. Read-only GET allowed even during maintenance mode
    await expect(
      guard.canActivate(
        makeCtx({
          method: 'GET',
          originalUrl: '/api/v1/orders',
          user: createMockPrincipal({ isPlatformStaff: false, roles: [] }),
        }),
      ),
    ).resolves.toBe(true);

    // 2. /admin/* mutation allowed during maintenance mode
    await expect(
      guard.canActivate(
        makeCtx({
          method: 'POST',
          originalUrl: '/api/v1/admin/settings',
          user: createMockPrincipal({ isPlatformStaff: false, roles: [] }),
        }),
      ),
    ).resolves.toBe(true);

    // 3. PLATFORM_OWNER mutation allowed even on tenant endpoint
    await expect(
      guard.canActivate(
        makeCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          user: createMockPrincipal(),
        }),
      ),
    ).resolves.toBe(true);

    // 4. Client mutation blocked with MAINTENANCE_MODE (HTTP 503) and custom message
    await expect(
      guard.canActivate(
        makeCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          user: createMockPrincipal({
            isPlatformStaff: false,
            activeTenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            roles: [
              {
                roleId: 'r-client',
                roleCode: 'CLIENT_OWNER',
                roleName: 'Client Owner',
                roleCategory: 'CLIENT',
                tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              },
            ],
          }),
        }),
      ),
    ).rejects.toMatchObject({
      code: 'MAINTENANCE_MODE',
      message: 'Scheduled DB index rebuild (15 min).',
    });

    try {
      await guard.canActivate(
        makeCtx({
          method: 'POST',
          originalUrl: '/api/v1/orders',
          user: createMockPrincipal({ isPlatformStaff: false, roles: [] }),
        }),
      );
    } catch (err) {
      expect(err).toBeInstanceOf(DomainException);
    }
  });
});
