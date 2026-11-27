import type { AuthMeDto, PermissionKey } from '@operix/contracts';
import {
  WORKSPACE_NAV_GROUPS,
  type WorkspaceNavGroup,
  type WorkspaceNavItem,
} from './navigation';

interface RouteAccessRule {
  prefix: string;
  requiredPerm?: PermissionKey;
  requiredAnyPerms?: readonly PermissionKey[];
  staffOnly?: boolean;
  clientAllowed?: boolean;
}

const SUBROUTE_RULES: readonly RouteAccessRule[] = [
  { prefix: '/portal/orders/new', requiredPerm: 'orders.create', clientAllowed: true },
  { prefix: '/portal/orders/', requiredPerm: 'orders.read', clientAllowed: true },
  { prefix: '/portal/returns/', requiredPerm: 'returns.read', clientAllowed: true },
  { prefix: '/portal/tickets/', requiredPerm: 'support.tickets.read', clientAllowed: true },
  { prefix: '/portal/inbox/', requiredPerm: 'inbox.conversations.read', clientAllowed: true },
  { prefix: '/app/inbox/', requiredPerm: 'inbox.conversations.read', staffOnly: true },
  { prefix: '/app/inbox', requiredPerm: 'inbox.conversations.read', staffOnly: true },
  { prefix: '/app/operations/orders/', requiredPerm: 'orders.read', staffOnly: true },
  { prefix: '/app/operations/returns/', requiredPerm: 'returns.read', staffOnly: true },
  { prefix: '/app/operations/shipments/', requiredPerm: 'courier.shipments.read', staffOnly: true },
  { prefix: '/app/operations/customers/', requiredPerm: 'customers.read', staffOnly: true },
  { prefix: '/app/crm/leads/', requiredPerm: 'crm.leads.read', staffOnly: true },
  { prefix: '/app/clients/', requiredPerm: 'clients.read', staffOnly: true },
  { prefix: '/app/automation/runs', requiredPerm: 'automation.workflows.read', staffOnly: true },
  { prefix: '/app/automation/workflows/', requiredPerm: 'automation.workflows.read', staffOnly: true },
  { prefix: '/app/knowledge/articles/', requiredPerm: 'knowledge.articles.read', staffOnly: true },
  { prefix: '/app/quality/reviews/', requiredPerm: 'qa.reviews.read', staffOnly: true },
  { prefix: '/app/support/tickets/', requiredPerm: 'support.tickets.read', staffOnly: true },
];

const MFA_ENROLLMENT_ALLOWED_PATHS = new Set(['/app/settings/security', '/app/settings/profile']);

const NAV_RULES_BY_LENGTH: RouteAccessRule[] = WORKSPACE_NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    prefix: item.href,
    requiredPerm: item.requiredPerm,
    requiredAnyPerms: item.requiredAnyPerms,
    staffOnly: item.staffOnly,
    clientAllowed: item.clientAllowed,
  })),
).sort((a, b) => b.prefix.length - a.prefix.length);

const ALL_RULES_BY_LENGTH: RouteAccessRule[] = [...SUBROUTE_RULES, ...NAV_RULES_BY_LENGTH].sort(
  (a, b) => b.prefix.length - a.prefix.length,
);

function normalizePathname(pathname: string): string {
  if (!pathname) return '/';
  const noQuery = pathname.split('?')[0] ?? '/';
  if (noQuery.length > 1 && noQuery.endsWith('/')) {
    return noQuery.slice(0, -1);
  }
  return noQuery;
}

export function canStaffPreviewPortal(
  permSet: ReadonlySet<PermissionKey>,
  activeTenantId: string | null,
): boolean {
  if (!activeTenantId) {
    return false;
  }
  return (
    permSet.has('platform.tenants.read') ||
    permSet.has('clients.onboarding.manage') ||
    permSet.has('clients.update')
  );
}

export function isNavItemVisible(
  item: WorkspaceNavItem,
  me: AuthMeDto,
  permSet: ReadonlySet<PermissionKey>,
  activeTenantId: string | null,
): boolean {
  if (me.mfaEnrollmentRequired) {
    return MFA_ENROLLMENT_ALLOWED_PATHS.has(item.href);
  }

  if (me.user.isPlatformStaff) {
    if (item.href.startsWith('/portal')) {
      if (me.tenants.length === 0 || !canStaffPreviewPortal(permSet, activeTenantId)) {
        return false;
      }
    }
  } else {
    if (item.staffOnly || !item.clientAllowed) {
      return false;
    }
    if (item.href.startsWith('/portal') && me.tenants.length === 0) {
      return false;
    }
  }

  if (item.requiredPerm && !permSet.has(item.requiredPerm)) {
    return false;
  }
  if (item.requiredAnyPerms && !item.requiredAnyPerms.some((k) => permSet.has(k))) {
    return false;
  }
  return true;
}

export function getVisibleNavGroups(
  me: AuthMeDto,
  activeTenantId: string | null = null,
): WorkspaceNavGroup[] {
  const permSet = new Set<PermissionKey>(me.permissions.map((p) => p.key));

  return WORKSPACE_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => isNavItemVisible(item, me, permSet, activeTenantId)),
  })).filter((g) => g.items.length > 0);
}

export interface RouteAccessDecision {
  allowed: boolean;
  reason?: 'MFA_REQUIRED' | 'STAFF_ONLY' | 'PERMISSION_DENIED' | 'TENANT_REQUIRED';
  requiredPerms?: PermissionKey[];
}

export function checkRouteAccess(me: AuthMeDto, rawPathname: string): RouteAccessDecision {
  const pathname = normalizePathname(rawPathname);

  if (me.mfaEnrollmentRequired) {
    if (MFA_ENROLLMENT_ALLOWED_PATHS.has(pathname)) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'MFA_REQUIRED' };
  }

  const permSet = new Set<PermissionKey>(me.permissions.map((p) => p.key));

  const matchedRule = ALL_RULES_BY_LENGTH.find((rule) => {
    if (rule.prefix.endsWith('/')) {
      return pathname.startsWith(rule.prefix);
    }
    return pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`);
  });

  if (!matchedRule) {
    if (!me.user.isPlatformStaff && (pathname.startsWith('/platform') || pathname.startsWith('/app'))) {
      return { allowed: false, reason: 'STAFF_ONLY' };
    }
    return { allowed: true };
  }

  if (!me.user.isPlatformStaff && (matchedRule.staffOnly || !matchedRule.clientAllowed)) {
    return { allowed: false, reason: 'STAFF_ONLY' };
  }

  if (pathname.startsWith('/portal') && me.tenants.length === 0) {
    return { allowed: false, reason: 'TENANT_REQUIRED' };
  }

  if (matchedRule.requiredPerm && !permSet.has(matchedRule.requiredPerm)) {
    return {
      allowed: false,
      reason: 'PERMISSION_DENIED',
      requiredPerms: [matchedRule.requiredPerm],
    };
  }

  if (
    matchedRule.requiredAnyPerms &&
    !matchedRule.requiredAnyPerms.some((k) => permSet.has(k))
  ) {
    return {
      allowed: false,
      reason: 'PERMISSION_DENIED',
      requiredPerms: [...matchedRule.requiredAnyPerms],
    };
  }

  return { allowed: true };
}
