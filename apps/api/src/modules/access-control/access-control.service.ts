import { Inject, Injectable } from '@nestjs/common';
import { PRIVILEGED_MFA_ROLES } from '@operix/config';
import type {
  AuthTenantAccessDto,
  PermissionCatalogDto,
  PermissionKey,
  RoleCategory,
  RoleCode,
  RoleMatrixDto,
  ScopeType,
} from '@operix/contracts';
import { and, asc, eq, inArray, isNull, lte, or, gt, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  mfaMethods,
  permissions,
  rolePermissions,
  roles,
  staffClientAssignments,
  tenantMembers,
  tenants,
  tenantSettings,
  userRoles,
  users,
  userSessions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal, ResolvedRoleBinding } from './access-control.types.js';

const SCOPE_RANK: Record<ScopeType, number> = {
  GLOBAL: 5,
  TENANT: 4,
  TEAM: 3,
  ASSIGNED: 2,
  OWN: 1,
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pickWiderScope(current: ScopeType | undefined, incoming: ScopeType): ScopeType {
  if (!current) {
    return incoming;
  }
  return SCOPE_RANK[incoming] > SCOPE_RANK[current] ? incoming : current;
}

@Injectable()
export class AccessControlService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async resolveSessionPrincipal(params: {
    userId: string;
    sessionId: string;
    tokenVersion: number;
    requestedTenantId: string | null;
    authTransport: 'cookie' | 'bearer';
  }): Promise<{
    principal: AuthenticatedPrincipal;
    accessibleTenants: AuthTenantAccessDto[];
    mfaRequiredByPolicy: boolean;
  }> {
    if (params.requestedTenantId && !UUID_REGEX.test(params.requestedTenantId)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Invalid X-Tenant-Id header format.');
    }

    const now = new Date();

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [sessionRow] = await tx
        .select({
          sessionId: userSessions.id,
          userId: userSessions.userId,
          mfaVerified: userSessions.mfaVerified,
          expiresAt: userSessions.expiresAt,
          revokedAt: userSessions.revokedAt,
          email: users.email,
          fullName: users.fullName,
          phone: users.phone,
          status: users.status,
          isPlatformStaff: users.isPlatformStaff,
          tokenVersion: users.tokenVersion,
        })
        .from(userSessions)
        .innerJoin(users, eq(users.id, userSessions.userId))
        .where(eq(userSessions.id, params.sessionId))
        .limit(1);

      if (
        !sessionRow ||
        sessionRow.userId !== params.userId ||
        sessionRow.revokedAt !== null ||
        sessionRow.expiresAt <= now ||
        sessionRow.status !== 'ACTIVE' ||
        sessionRow.tokenVersion !== params.tokenVersion
      ) {
        throw new DomainException('SESSION_EXPIRED', 'Session is expired or has been revoked.');
      }

      const [mfaRow] = await tx
        .select({ isEnabled: mfaMethods.isEnabled })
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, sessionRow.userId))
        .limit(1);

      const mfaEnabled = Boolean(mfaRow?.isEnabled);

      const boundRoles = await tx
        .select({
          roleId: roles.id,
          roleCode: roles.code,
          roleName: roles.name,
          roleCategory: roles.roleCategory,
          tenantId: userRoles.tenantId,
          scopeOverride: userRoles.scopeOverride,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, sessionRow.userId));

      const roleIds = Array.from(new Set(boundRoles.map((r) => r.roleId)));
      const permRows =
        roleIds.length > 0
          ? await tx
              .select({
                roleId: rolePermissions.roleId,
                key: permissions.key,
                defaultScope: rolePermissions.defaultScope,
              })
              .from(rolePermissions)
              .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
              .where(inArray(rolePermissions.roleId, roleIds))
          : [];

      const permsByRole = new Map<string, Array<{ key: PermissionKey; scope: ScopeType }>>();
      for (const row of permRows) {
        const list = permsByRole.get(row.roleId) ?? [];
        list.push({ key: row.key as PermissionKey, scope: row.defaultScope });
        permsByRole.set(row.roleId, list);
      }

      const globalPermissions = new Map<PermissionKey, ScopeType>();
      const tenantPermissions = new Map<string, Map<PermissionKey, ScopeType>>();
      const resolvedRoles: ResolvedRoleBinding[] = [];

      for (const binding of boundRoles) {
        resolvedRoles.push({
          roleId: binding.roleId,
          roleCode: binding.roleCode as RoleCode,
          roleName: binding.roleName,
          roleCategory: binding.roleCategory as RoleCategory,
          tenantId: binding.tenantId,
        });

        const roleGrants = permsByRole.get(binding.roleId) ?? [];
        if (binding.tenantId === null) {
          for (const grant of roleGrants) {
            const effectiveScope = binding.scopeOverride ?? grant.scope;
            globalPermissions.set(
              grant.key,
              pickWiderScope(globalPermissions.get(grant.key), effectiveScope),
            );
          }
        } else {
          const tMap = tenantPermissions.get(binding.tenantId) ?? new Map<PermissionKey, ScopeType>();
          for (const grant of roleGrants) {
            const effectiveScope = binding.scopeOverride ?? grant.scope;
            tMap.set(grant.key, pickWiderScope(tMap.get(grant.key), effectiveScope));
          }
          tenantPermissions.set(binding.tenantId, tMap);
        }
      }

      const isGlobalPlatformAdmin = resolvedRoles.some(
        (r) => r.tenantId === null && (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
      );

      let authorizedTenantIds = new Set<string>();
      let accessibleTenants: AuthTenantAccessDto[] = [];

      if (isGlobalPlatformAdmin) {
        const allTenants = await tx
          .select({
            id: tenants.id,
            name: tenants.name,
            slug: tenants.slug,
            status: tenants.status,
          })
          .from(tenants)
          .orderBy(asc(tenants.name))
          .limit(100);
        accessibleTenants = allTenants;
        authorizedTenantIds = new Set(allTenants.map((t) => t.id));
      } else if (sessionRow.isPlatformStaff) {
        const activeAssignments = await tx
          .select({ tenantId: staffClientAssignments.tenantId })
          .from(staffClientAssignments)
          .where(
            and(
              eq(staffClientAssignments.userId, sessionRow.userId),
              eq(staffClientAssignments.isActive, true),
              lte(staffClientAssignments.startsAt, now),
              or(isNull(staffClientAssignments.endsAt), gt(staffClientAssignments.endsAt, now)),
            ),
          );
        const assignedIds = Array.from(new Set(activeAssignments.map((a) => a.tenantId)));
        authorizedTenantIds = new Set(assignedIds);

        if (assignedIds.length > 0) {
          accessibleTenants = await tx
            .select({
              id: tenants.id,
              name: tenants.name,
              slug: tenants.slug,
              status: tenants.status,
            })
            .from(tenants)
            .where(inArray(tenants.id, assignedIds))
            .orderBy(asc(tenants.name));
        }
      } else {
        const activeMemberships = await tx
          .select({ tenantId: tenantMembers.tenantId })
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.userId, sessionRow.userId),
              eq(tenantMembers.status, 'ACTIVE'),
            ),
          );
        const memberTenantIds = Array.from(new Set(activeMemberships.map((m) => m.tenantId)));
        authorizedTenantIds = new Set(memberTenantIds);

        if (memberTenantIds.length > 0) {
          accessibleTenants = await tx
            .select({
              id: tenants.id,
              name: tenants.name,
              slug: tenants.slug,
              status: tenants.status,
            })
            .from(tenants)
            .where(inArray(tenants.id, memberTenantIds))
            .orderBy(asc(tenants.name));
        }
      }

      let activeTenantId: string | null = null;
      let tenantRequiresMfa = false;

      if (params.requestedTenantId) {
        const [targetTenant] = await tx
          .select({ id: tenants.id, requireMfa: tenantSettings.requireMfaForMembers })
          .from(tenants)
          .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
          .where(eq(tenants.id, params.requestedTenantId))
          .limit(1);

        if (!targetTenant) {
          throw new DomainException('TENANT_SCOPE_VIOLATION', 'Target tenant does not exist.');
        }

        const hasTenantAccess = isGlobalPlatformAdmin || authorizedTenantIds.has(params.requestedTenantId);
        if (!hasTenantAccess) {
          throw new DomainException(
            'TENANT_SCOPE_VIOLATION',
            'User does not have active tenant membership or staff assignment for this tenant.',
          );
        }

        activeTenantId = params.requestedTenantId;
        tenantRequiresMfa = Boolean(targetTenant.requireMfa);
      } else if (accessibleTenants.length === 1 && !isGlobalPlatformAdmin) {
        const singleTenantId = accessibleTenants[0]?.id;
        if (singleTenantId) {
          const [settingsRow] = await tx
            .select({ requireMfa: tenantSettings.requireMfaForMembers })
            .from(tenantSettings)
            .where(eq(tenantSettings.tenantId, singleTenantId))
            .limit(1);
          tenantRequiresMfa = Boolean(settingsRow?.requireMfa);
        }
      }

      const effectivePermissions = new Map<PermissionKey, ScopeType>(globalPermissions);
      if (activeTenantId && authorizedTenantIds.has(activeTenantId)) {
        const scopedMap = tenantPermissions.get(activeTenantId);
        if (scopedMap) {
          for (const [k, s] of scopedMap.entries()) {
            effectivePermissions.set(k, pickWiderScope(effectivePermissions.get(k), s));
          }
        }
      }

      const hasPrivilegedRole = resolvedRoles.some((r) =>
        (PRIVILEGED_MFA_ROLES as readonly string[]).includes(r.roleCode),
      );
      const mfaRequiredByPolicy = hasPrivilegedRole || mfaEnabled || tenantRequiresMfa;
      const mfaEnrollmentRequired = (hasPrivilegedRole || tenantRequiresMfa) && !mfaEnabled;

      return {
        principal: {
          userId: sessionRow.userId,
          email: sessionRow.email,
          fullName: sessionRow.fullName,
          phone: sessionRow.phone,
          isPlatformStaff: sessionRow.isPlatformStaff,
          sessionId: sessionRow.sessionId,
          tokenVersion: sessionRow.tokenVersion,
          mfaEnabled,
          mfaVerified: sessionRow.mfaVerified,
          mfaEnrollmentRequired,
          activeTenantId,
          authTransport: params.authTransport,
          roles: resolvedRoles,
          globalPermissions,
          tenantPermissions,
          effectivePermissions,
        },
        accessibleTenants,
        mfaRequiredByPolicy,
      };
    });
  }

  async listPermissionsCatalog(): Promise<PermissionCatalogDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx.select().from(permissions).orderBy(asc(permissions.permId));
      return rows.map((r) => ({
        id: r.id,
        permId: r.permId,
        key: r.key as PermissionKey,
        moduleCode: r.moduleCode,
        description: r.description,
      }));
    });
  }

  async listRoleMatrix(): Promise<RoleMatrixDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const allRoles = await tx
        .select()
        .from(roles)
        .where(sql`${roles.tenantId} IS NULL`)
        .orderBy(asc(roles.roleCategory), asc(roles.code));

      const grants = await tx
        .select({
          roleId: rolePermissions.roleId,
          permId: permissions.permId,
          key: permissions.key,
          scope: rolePermissions.defaultScope,
        })
        .from(rolePermissions)
        .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
        .orderBy(asc(permissions.permId));

      const byRole = new Map<string, Array<{ permId: string; key: PermissionKey; scope: ScopeType }>>();
      for (const g of grants) {
        const list = byRole.get(g.roleId) ?? [];
        list.push({
          permId: g.permId,
          key: g.key as PermissionKey,
          scope: g.scope,
        });
        byRole.set(g.roleId, list);
      }

      return allRoles.map((r) => ({
        id: r.id,
        code: r.code as RoleCode,
        name: r.name,
        roleCategory: r.roleCategory as RoleCategory,
        isSystem: r.isSystem,
        permissions: byRole.get(r.id) ?? [],
      }));
    });
  }
}
