import { PERMISSION_KEYS } from '@operix/contracts';
import { describe, expect, it } from 'vitest';
import { getRolePermissionMappings, PERMISSION_CATALOG, SYSTEM_ROLES } from './rbac.catalog.js';

describe('Phase 03 RBAC Catalog Completeness', () => {
  it('defines all 13 canonical human roles across PLATFORM and CLIENT categories', () => {
    expect(SYSTEM_ROLES).toHaveLength(13);
    const platform = SYSTEM_ROLES.filter((r) => r.roleCategory === 'PLATFORM');
    const client = SYSTEM_ROLES.filter((r) => r.roleCategory === 'CLIENT');
    expect(platform).toHaveLength(9);
    expect(client).toHaveLength(4);
  });

  it('defines all 105 unique PERM-001..PERM-105 keys matching @operix/contracts', () => {
    expect(PERMISSION_CATALOG).toHaveLength(105);
    expect(PERMISSION_CATALOG.map((p) => p.key)).toEqual([...PERMISSION_KEYS]);
    expect(PERMISSION_CATALOG[0]?.permId).toBe('PERM-001');
    expect(PERMISSION_CATALOG[104]?.permId).toBe('PERM-105');
  });

  it('strictly excludes internal notes and platform admin privileges from client roles', () => {
    const mappings = getRolePermissionMappings();
    const clientRoleCodes = new Set([
      'CLIENT_OWNER',
      'CLIENT_MANAGER',
      'CLIENT_STAFF',
      'CLIENT_FINANCE_VIEWER',
    ]);

    const clientForbidden = mappings.filter(
      (m) =>
        clientRoleCodes.has(m.roleCode) &&
        (m.permissionKey.startsWith('platform.') ||
          m.permissionKey.startsWith('inbox.internal_notes')),
    );
    expect(clientForbidden).toEqual([]);
  });
});
