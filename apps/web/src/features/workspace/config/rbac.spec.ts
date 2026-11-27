import { describe, expect, it } from 'vitest';
import type { AuthMeDto, PermissionKey } from '@operix/contracts';
import { checkRouteAccess, getVisibleNavGroups } from './rbac';

function makeMe(overrides: {
  isPlatformStaff: boolean;
  roleCode: AuthMeDto['roles'][number]['roleCode'];
  perms: PermissionKey[];
  tenants?: AuthMeDto['tenants'];
  mfaEnrollmentRequired?: boolean;
}): AuthMeDto {
  return {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'user@local.operixbd.com',
      fullName: 'Test User',
      phone: null,
      status: 'ACTIVE',
      isPlatformStaff: overrides.isPlatformStaff,
      mfaEnabled: !overrides.mfaEnrollmentRequired,
      mfaVerified: !overrides.mfaEnrollmentRequired,
      lastLoginAt: null,
    },
    roles: [
      {
        roleId: '22222222-2222-4222-8222-222222222222',
        roleCode: overrides.roleCode,
        roleName: overrides.roleCode,
        roleCategory: overrides.isPlatformStaff ? 'PLATFORM' : 'CLIENT',
        tenantId: overrides.isPlatformStaff ? null : '33333333-3333-4333-8333-333333333333',
      },
    ],
    tenants: overrides.tenants ?? [
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Dhaka Threadz',
        slug: 'dhaka-threadz',
        status: 'ACTIVE',
      },
    ],
    permissions: overrides.perms.map((key) => ({ key, scope: 'TENANT' })),
    mfaEnrollmentRequired: Boolean(overrides.mfaEnrollmentRequired),
  };
}

describe('Workspace RBAC Sidebar & Route Access Guards', () => {
  it('hides SELLER PORTAL group from operational specialists even when assigned tenants exist', () => {
    const opsExec = makeMe({
      isPlatformStaff: true,
      roleCode: 'OPERATIONS_EXECUTIVE',
      perms: ['customers.read', 'orders.read', 'inbox.conversations.read', 'notifications.read'],
    });

    const groups = getVisibleNavGroups(opsExec, '33333333-3333-4333-8333-333333333333');
    const groupIds = groups.map((g) => g.id);

    expect(groupIds).not.toContain('portal');
    expect(groupIds).not.toContain('platform');
    expect(groupIds).toContain('overview');
    expect(groupIds).toContain('inbox');

    expect(checkRouteAccess(opsExec, '/platform/users')).toEqual({
      allowed: false,
      reason: 'PERMISSION_DENIED',
      requiredPerms: ['platform.users.read'],
    });
    expect(checkRouteAccess(opsExec, '/app/finance/overview')).toEqual({
      allowed: false,
      reason: 'PERMISSION_DENIED',
      requiredPerms: ['reports.finance.read'],
    });
  });

  it('shows SELLER PORTAL items for global platform admins only when a specific tenant is active', () => {
    const owner = makeMe({
      isPlatformStaff: true,
      roleCode: 'PLATFORM_OWNER',
      perms: ['platform.dashboard.read', 'platform.tenants.read', 'clients.read', 'orders.read'],
    });

    const globalGroups = getVisibleNavGroups(owner, null);
    expect(globalGroups.some((g) => g.id === 'portal')).toBe(false);
    expect(globalGroups.some((g) => g.id === 'platform')).toBe(true);

    const tenantGroups = getVisibleNavGroups(owner, '33333333-3333-4333-8333-333333333333');
    expect(tenantGroups.some((g) => g.id === 'portal')).toBe(true);
  });

  it('strictly hides portal settings, agreement, and billing routes from CLIENT_STAFF', () => {
    const clientStaff = makeMe({
      isPlatformStaff: false,
      roleCode: 'CLIENT_STAFF',
      perms: ['customers.read', 'orders.read', 'orders.create', 'notifications.read', 'support.tickets.read'],
    });

    const hrefs = getVisibleNavGroups(clientStaff).flatMap((g) => g.items.map((i) => i.href));

    expect(hrefs).toContain('/portal/orders');
    expect(hrefs).toContain('/portal/customers');
    expect(hrefs).toContain('/portal/settings/notifications');
    expect(hrefs).not.toContain('/portal/dashboard');
    expect(hrefs).not.toContain('/portal/agreement');
    expect(hrefs).not.toContain('/portal/settings/business');
    expect(hrefs).not.toContain('/portal/settings/business-hours');
    expect(hrefs).not.toContain('/portal/team');
    expect(hrefs).not.toContain('/portal/invoices');
    expect(hrefs).not.toContain('/app/dashboard');

    expect(checkRouteAccess(clientStaff, '/portal/agreement').allowed).toBe(false);
    expect(checkRouteAccess(clientStaff, '/portal/settings/business').allowed).toBe(false);
    expect(checkRouteAccess(clientStaff, '/app/operations/orders').allowed).toBe(false);
    expect(checkRouteAccess(clientStaff, '/portal/orders/new').allowed).toBe(true);
  });

  it('blocks CLIENT_FINANCE_VIEWER from creating orders while allowing invoices and orders read', () => {
    const financeViewer = makeMe({
      isPlatformStaff: false,
      roleCode: 'CLIENT_FINANCE_VIEWER',
      perms: ['subscriptions.read', 'orders.read', 'billing.invoices.read', 'notifications.read'],
    });

    expect(checkRouteAccess(financeViewer, '/portal/invoices').allowed).toBe(true);
    expect(checkRouteAccess(financeViewer, '/portal/orders').allowed).toBe(true);
    expect(checkRouteAccess(financeViewer, '/portal/orders/new')).toEqual({
      allowed: false,
      reason: 'PERMISSION_DENIED',
      requiredPerms: ['orders.create'],
    });
  });

  it('locks navigation to security & profile routes when MFA enrollment is required', () => {
    const pendingOwner = makeMe({
      isPlatformStaff: true,
      roleCode: 'PLATFORM_OWNER',
      perms: ['platform.dashboard.read', 'platform.users.manage'],
      mfaEnrollmentRequired: true,
    });

    const hrefs = getVisibleNavGroups(pendingOwner, null).flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs).toEqual(['/app/settings/profile', '/app/settings/security']);
    expect(checkRouteAccess(pendingOwner, '/platform/users')).toEqual({
      allowed: false,
      reason: 'MFA_REQUIRED',
    });
    expect(checkRouteAccess(pendingOwner, '/app/settings/security').allowed).toBe(true);
  });
});
