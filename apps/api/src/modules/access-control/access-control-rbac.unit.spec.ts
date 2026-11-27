import { describe, expect, it, vi } from 'vitest';
import { REALTIME_EVENTS } from '@operix/contracts';
import type { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from './access-control.types.js';
import { AccessControlService } from './access-control.service.js';

function createPlatformOwnerPrincipal(): AuthenticatedPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'owner@local.operixbd.com',
    fullName: 'Tariq Mahmud',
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
    globalPermissions: new Map([['platform.users.manage', 'GLOBAL']]),
    tenantPermissions: new Map(),
    effectivePermissions: new Map([['platform.users.manage', 'GLOBAL']]),
  };
}

describe('AccessControlService RBAC unit safeguards & cache invalidation', () => {
  it('clears the in-memory role permissions cache on invalidateRolePermissionsCache()', () => {
    const service = new AccessControlService({} as TenantDbService);
    (service as unknown as { rolePermsCache: unknown }).rolePermsCache = {
      expiresAt: Date.now() + 60_000,
      byRole: new Map(),
    };
    service.invalidateRolePermissionsCache();
    expect((service as unknown as { rolePermsCache: unknown }).rolePermsCache).toBeNull();
  });

  it('rejects non-OWNER callers attempting to update PLATFORM_OWNER permissions', async () => {
    const roleId = '33333333-3333-4333-8333-333333333333';
    const fakeTx = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: roleId,
                code: 'PLATFORM_OWNER',
                name: 'Platform Owner',
                roleCategory: 'PLATFORM',
                isSystem: true,
              },
            ],
          }),
        }),
      }),
    };
    const fakeTenantDb = {
      withSystemBypass: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeTx),
    } as unknown as TenantDbService;

    const service = new AccessControlService(fakeTenantDb);
    const nonOwner = createPlatformOwnerPrincipal();
    nonOwner.roles = [
      {
        roleId: '44444444-4444-4444-8444-444444444444',
        roleCode: 'PLATFORM_ADMIN',
        roleName: 'Platform Admin',
        roleCategory: 'PLATFORM',
        tenantId: null,
      },
    ];

    await expect(
      service.updateRolePermissions({
        principal: nonOwner,
        roleId,
        dto: { permissions: [] },
        ipAddress: '127.0.0.1',
      }),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('invalidates cache and emits RBAC_UPDATED realtime event after role permissions update', async () => {
    const roleId = '55555555-5555-4555-8555-555555555555';
    const holderId = '66666666-6666-4666-8666-666666666666';
    const permRowId = '77777777-7777-4777-8777-777777777777';

    const insertMock = vi.fn().mockResolvedValue(undefined);
    const deleteMock = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const emitRbacUpdated = vi.fn().mockResolvedValue(undefined);
    const auditRecord = vi.fn().mockResolvedValue(undefined);

    let selectCount = 0;
    const fakeTx = {
      select: () => {
        selectCount += 1;
        if (selectCount === 1) {
          return {
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    id: roleId,
                    code: 'SALES_AGENT',
                    name: 'Sales Agent',
                    roleCategory: 'PLATFORM',
                    isSystem: true,
                  },
                ],
              }),
            }),
          };
        }
        if (selectCount === 2) {
          return {
            from: async () => [{ id: permRowId, permId: 'PERM-012', key: 'crm.leads.read' }],
          };
        }
        if (selectCount === 3) {
          return {
            from: () => ({
              innerJoin: () => ({
                where: () => ({
                  orderBy: async () => [],
                }),
              }),
            }),
          };
        }
        if (selectCount === 4) {
          return {
            from: () => ({
              where: async () => [{ userId: holderId }],
            }),
          };
        }
        return {
          from: () => ({
            innerJoin: () => ({
              where: async () => [{ userId: createPlatformOwnerPrincipal().userId }],
            }),
          }),
        };
      },
      delete: deleteMock,
      insert: () => ({ values: insertMock }),
    };

    const fakeTenantDb = {
      withSystemBypass: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeTx),
    } as unknown as TenantDbService;
    const fakeModuleRef = {
      get: () => ({ emitRbacUpdated }),
    };

    const service = new AccessControlService(
      fakeTenantDb,
      { record: auditRecord } as never,
      fakeModuleRef as never,
    );

    const updated = await service.updateRolePermissions({
      principal: createPlatformOwnerPrincipal(),
      roleId,
      dto: { permissions: [{ permId: 'PERM-012', scope: 'ASSIGNED' }] },
      ipAddress: '127.0.0.1',
    });

    expect(updated.code).toBe('SALES_AGENT');
    expect(updated.permissions).toEqual([
      { permId: 'PERM-012', key: 'crm.leads.read', scope: 'ASSIGNED' },
    ]);
    expect(REALTIME_EVENTS.RBAC_UPDATED).toBe('rbac.updated');
    expect(emitRbacUpdated).toHaveBeenCalledWith(
      [holderId, createPlatformOwnerPrincipal().userId],
      expect.objectContaining({
        reason: 'ROLE_PERMISSIONS_UPDATED',
        roleId,
        roleCode: 'SALES_AGENT',
      }),
    );
  });
});
