import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PRIVILEGED_MFA_ROLES } from '@operix/config';
import type {
  AuthTenantAccessDto,
  PermissionCatalogDto,
  PermissionKey,
  PermissionsCatalogQueryDto,
  RoleCategory,
  RoleCode,
  RoleMatrixDto,
  ScopeType,
  UpdateRolePermissionsDto,
} from '@operix/contracts';
import { and, asc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildPaginationMeta,
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { resolveStaffAccessibleTenantIds } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  apiKeys,
  mfaMethods,
  permissions,
  rolePermissions,
  roles,
  tenantMembers,
  tenants,
  tenantSettings,
  userRoles,
  users,
  userSessions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal, ResolvedRoleBinding, TenantContextData } from './access-control.types.js';

const ROLE_PERMISSIONS_CACHE_TTL_MS = 15_000;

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

const PROTECTED_OWNER_PERMS: ReadonlySet<PermissionKey> = new Set([
  'platform.dashboard.read',
  'platform.users.read',
  'platform.users.manage',
  'security.audit.read',
]);

@Injectable()
export class AccessControlService {
  private rolePermsCache: {
    expiresAt: number;
    byRole: Map<string, Array<{ key: PermissionKey; scope: ScopeType }>>;
  } | null = null;

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Optional() @Inject(AuditService) private readonly auditService?: AuditService,
    @Optional() @Inject(ModuleRef) private readonly moduleRef?: ModuleRef,
  ) {}

  invalidateRolePermissionsCache(): void {
    this.rolePermsCache = null;
  }

  private async getPermissionsByRoleMap(
    tx: Parameters<Parameters<TenantDbService['withSystemBypass']>[0]>[0],
    roleIds: string[],
  ): Promise<Map<string, Array<{ key: PermissionKey; scope: ScopeType }>>> {
    if (roleIds.length === 0) {
      return new Map();
    }
    const nowMs = Date.now();
    if (
      this.rolePermsCache &&
      this.rolePermsCache.expiresAt > nowMs &&
      roleIds.every((id) => this.rolePermsCache!.byRole.has(id))
    ) {
      return this.rolePermsCache.byRole;
    }

    const allRows = await tx
      .select({
        roleId: rolePermissions.roleId,
        key: permissions.key,
        defaultScope: rolePermissions.defaultScope,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId));

    const byRole = new Map<string, Array<{ key: PermissionKey; scope: ScopeType }>>();
    for (const row of allRows) {
      const list = byRole.get(row.roleId) ?? [];
      list.push({ key: row.key as PermissionKey, scope: row.defaultScope });
      byRole.set(row.roleId, list);
    }
    this.rolePermsCache = {
      expiresAt: nowMs + ROLE_PERMISSIONS_CACHE_TTL_MS,
      byRole,
    };
    return byRole;
  }

  async resolveSessionPrincipal(params: {
    userId: string;
    sessionId: string;
    tokenVersion: number;
    requestedTenantId: string | null;
    authTransport: 'cookie' | 'bearer';
    fallbackOnInvalidTenant?: boolean;
  }): Promise<{
    principal: AuthenticatedPrincipal;
    accessibleTenants: AuthTenantAccessDto[];
    mfaRequiredByPolicy: boolean;
  }> {
    const validRequestedTenantId =
      params.requestedTenantId && UUID_REGEX.test(params.requestedTenantId)
        ? params.requestedTenantId
        : null;
    if (params.requestedTenantId && !validRequestedTenantId && !params.fallbackOnInvalidTenant) {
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
          mfaEnabled: mfaMethods.isEnabled,
        })
        .from(userSessions)
        .innerJoin(users, eq(users.id, userSessions.userId))
        .leftJoin(mfaMethods, eq(mfaMethods.userId, users.id))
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

      const mfaEnabled = Boolean(sessionRow.mfaEnabled);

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
      const permsByRole = await this.getPermissionsByRoleMap(tx, roleIds);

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
      const requireMfaByTenantId = new Map<string, boolean>();
      const resolvedTenantContexts = new Map<string, TenantContextData>();

      if (isGlobalPlatformAdmin) {
        const allTenants = await tx
          .select({
            id: tenants.id,
            name: tenants.name,
            slug: tenants.slug,
            status: tenants.status,
            requireMfa: tenantSettings.requireMfaForMembers,
          })
          .from(tenants)
          .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
          .orderBy(asc(tenants.name))
          .limit(100);
        for (const t of allTenants) {
          requireMfaByTenantId.set(t.id, Boolean(t.requireMfa));
          resolvedTenantContexts.set(t.id, {
            tenantId: t.id,
            tenantSlug: t.slug,
            tenantName: t.name,
            tenantStatus: t.status,
            accessSource: 'PLATFORM_GLOBAL_ADMIN',
          });
        }
        accessibleTenants = allTenants.map(({ id, name, slug, status }) => ({
          id,
          name,
          slug,
          status,
        }));
        authorizedTenantIds = new Set(accessibleTenants.map((t) => t.id));
      } else if (sessionRow.isPlatformStaff) {
        authorizedTenantIds = await resolveStaffAccessibleTenantIds(tx, sessionRow.userId, now);
        const assignedIds = Array.from(authorizedTenantIds);

        if (assignedIds.length > 0) {
          const rows = await tx
            .select({
              id: tenants.id,
              name: tenants.name,
              slug: tenants.slug,
              status: tenants.status,
              requireMfa: tenantSettings.requireMfaForMembers,
            })
            .from(tenants)
            .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
            .where(inArray(tenants.id, assignedIds))
            .orderBy(asc(tenants.name));
          for (const t of rows) {
            requireMfaByTenantId.set(t.id, Boolean(t.requireMfa));
            resolvedTenantContexts.set(t.id, {
              tenantId: t.id,
              tenantSlug: t.slug,
              tenantName: t.name,
              tenantStatus: t.status,
              accessSource: 'STAFF_ASSIGNMENT',
            });
          }
          accessibleTenants = rows.map(({ id, name, slug, status }) => ({
            id,
            name,
            slug,
            status,
          }));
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
          const rows = await tx
            .select({
              id: tenants.id,
              name: tenants.name,
              slug: tenants.slug,
              status: tenants.status,
              requireMfa: tenantSettings.requireMfaForMembers,
            })
            .from(tenants)
            .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
            .where(inArray(tenants.id, memberTenantIds))
            .orderBy(asc(tenants.name));
          for (const t of rows) {
            requireMfaByTenantId.set(t.id, Boolean(t.requireMfa));
            resolvedTenantContexts.set(t.id, {
              tenantId: t.id,
              tenantSlug: t.slug,
              tenantName: t.name,
              tenantStatus: t.status,
              accessSource: 'CLIENT_MEMBER',
            });
          }
          accessibleTenants = rows.map(({ id, name, slug, status }) => ({
            id,
            name,
            slug,
            status,
          }));
        }
      }

      let activeTenantId: string | null = null;
      let tenantRequiresMfa = false;

      if (validRequestedTenantId) {
        if (resolvedTenantContexts.has(validRequestedTenantId)) {
          activeTenantId = validRequestedTenantId;
          tenantRequiresMfa = requireMfaByTenantId.get(validRequestedTenantId) ?? false;
        } else {
          const [targetTenant] = await tx
            .select({
              id: tenants.id,
              slug: tenants.slug,
              name: tenants.name,
              status: tenants.status,
              requireMfa: tenantSettings.requireMfaForMembers,
            })
            .from(tenants)
            .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
            .where(eq(tenants.id, validRequestedTenantId))
            .limit(1);

          if (!targetTenant) {
            if (!params.fallbackOnInvalidTenant) {
              throw new DomainException('TENANT_SCOPE_VIOLATION', 'Target tenant does not exist.');
            }
          } else {
            const hasTenantAccess =
              isGlobalPlatformAdmin || authorizedTenantIds.has(validRequestedTenantId);
            if (!hasTenantAccess) {
              if (!params.fallbackOnInvalidTenant) {
                throw new DomainException(
                  'TENANT_SCOPE_VIOLATION',
                  'User does not have active tenant membership or staff assignment for this tenant.',
                );
              }
            } else {
              resolvedTenantContexts.set(targetTenant.id, {
                tenantId: targetTenant.id,
                tenantSlug: targetTenant.slug,
                tenantName: targetTenant.name,
                tenantStatus: targetTenant.status,
                accessSource: isGlobalPlatformAdmin
                  ? 'PLATFORM_GLOBAL_ADMIN'
                  : sessionRow.isPlatformStaff
                    ? 'STAFF_ASSIGNMENT'
                    : 'CLIENT_MEMBER',
              });
              activeTenantId = validRequestedTenantId;
              tenantRequiresMfa = Boolean(targetTenant.requireMfa);
            }
          }
        }
      }

      if (!activeTenantId && accessibleTenants.length === 1 && !isGlobalPlatformAdmin) {
        const singleTenantId = accessibleTenants[0]?.id;
        if (singleTenantId) {
          activeTenantId = singleTenantId;
          tenantRequiresMfa = requireMfaByTenantId.get(singleTenantId) ?? false;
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
          resolvedTenantContexts,
        },
        accessibleTenants,
        mfaRequiredByPolicy,
      };
    });
  }

  async resolveApiKeyPrincipal(params: {
    rawApiKey: string;
    requestedTenantId: string | null;
  }): Promise<AuthenticatedPrincipal> {
    if (params.requestedTenantId && !UUID_REGEX.test(params.requestedTenantId)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Invalid X-Tenant-Id header format.');
    }

    const keyHash = createHash('sha256').update(params.rawApiKey, 'utf8').digest('hex');
    const now = new Date();

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [keyRow] = await tx
        .select({
          id: apiKeys.id,
          tenantId: apiKeys.tenantId,
          name: apiKeys.name,
          permissions: apiKeys.permissions,
          revokedAt: apiKeys.revokedAt,
          expiresAt: apiKeys.expiresAt,
          createdBy: apiKeys.createdBy,
          creatorEmail: users.email,
          creatorStatus: users.status,
        })
        .from(apiKeys)
        .innerJoin(users, eq(users.id, apiKeys.createdBy))
        .where(eq(apiKeys.keyHash, keyHash))
        .limit(1);

      if (!keyRow || keyRow.creatorStatus !== 'ACTIVE') {
        throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid API key.');
      }

      if (keyRow.revokedAt !== null || (keyRow.expiresAt !== null && keyRow.expiresAt <= now)) {
        throw new DomainException('SESSION_EXPIRED', 'API key has been revoked or expired.');
      }

      if (keyRow.tenantId !== null && params.requestedTenantId && params.requestedTenantId !== keyRow.tenantId) {
        throw new DomainException(
          'TENANT_SCOPE_VIOLATION',
          'API key is scoped to a different tenant and cannot access this resource.',
        );
      }

      await tx
        .update(apiKeys)
        .set({ lastUsedAt: now })
        .where(eq(apiKeys.id, keyRow.id));

      const globalPermissions = new Map<PermissionKey, ScopeType>();
      const tenantPermissions = new Map<string, Map<PermissionKey, ScopeType>>();
      const effectivePermissions = new Map<PermissionKey, ScopeType>();

      const granted = Array.isArray(keyRow.permissions) ? keyRow.permissions : [];
      if (keyRow.tenantId === null) {
        for (const perm of granted) {
          globalPermissions.set(perm, 'GLOBAL');
          effectivePermissions.set(perm, 'GLOBAL');
        }
      } else {
        const tMap = new Map<PermissionKey, ScopeType>();
        for (const perm of granted) {
          tMap.set(perm, 'TENANT');
          effectivePermissions.set(perm, 'TENANT');
        }
        tenantPermissions.set(keyRow.tenantId, tMap);
      }

      return {
        userId: keyRow.createdBy,
        email: keyRow.creatorEmail,
        fullName: `API Key: ${keyRow.name}`,
        phone: null,
        isPlatformStaff: keyRow.tenantId === null,
        sessionId: keyRow.id,
        tokenVersion: 1,
        mfaEnabled: true,
        mfaVerified: true,
        mfaEnrollmentRequired: false,
        activeTenantId: keyRow.tenantId ?? params.requestedTenantId,
        authTransport: 'bearer',
        isApiKey: true,
        apiKeyId: keyRow.id,
        apiKeyTenantId: keyRow.tenantId,
        roles:
          keyRow.tenantId === null
            ? [
                {
                  roleId: keyRow.id,
                  roleCode: 'PLATFORM_OWNER',
                  roleName: 'Scoped Platform API Key',
                  roleCategory: 'PLATFORM',
                  tenantId: null,
                },
              ]
            : [],
        globalPermissions,
        tenantPermissions,
        effectivePermissions,
      };
    });
  }

  async listPermissionsCatalog(
    query: PermissionsCatalogQueryDto = { page: 1, limit: 50, sortOrder: 'desc' },
  ): Promise<PaginatedResult<PermissionCatalogDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.moduleCode?.trim()) {
        filters.push(eq(permissions.moduleCode, query.moduleCode.trim()));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(permissions.permId, pattern),
            ilike(permissions.key, pattern),
            ilike(permissions.moduleCode, pattern),
            ilike(permissions.description, pattern),
          )!,
        );
      }
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(permissions)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          permId: permissions.permId,
          key: permissions.key,
          moduleCode: permissions.moduleCode,
          description: permissions.description,
        },
        query.sortBy,
        query.sortOrder,
        asc(permissions.permId),
      );

      const rows = await tx
        .select()
        .from(permissions)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.id,
          permId: r.permId,
          key: r.key as PermissionKey,
          moduleCode: r.moduleCode,
          description: r.description,
        })),
        buildPaginationMeta(query.page, query.limit, total),
      );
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

  async updateRolePermissions(params: {
    principal: AuthenticatedPrincipal;
    roleId: string;
    dto: UpdateRolePermissionsDto;
    ipAddress: string | null;
  }): Promise<RoleMatrixDto> {
    if (!UUID_REGEX.test(params.roleId)) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid role identifier.');
    }

    const callerIsOwner = params.principal.roles.some((r) => r.roleCode === 'PLATFORM_OWNER');

    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const [roleRow] = await tx
        .select()
        .from(roles)
        .where(and(eq(roles.id, params.roleId), sql`${roles.tenantId} IS NULL`))
        .limit(1);

      if (!roleRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Role not found.');
      }

      if (roleRow.code === 'PLATFORM_OWNER' && !callerIsOwner) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Only Platform Owner may modify the Platform Owner permission matrix.',
        );
      }

      const allPerms = await tx
        .select({
          id: permissions.id,
          permId: permissions.permId,
          key: permissions.key,
        })
        .from(permissions);

      const permByPermId = new Map(allPerms.map((p) => [p.permId, p]));
      const deduped = new Map<
        string,
        { permissionId: string; permId: string; key: PermissionKey; defaultScope: ScopeType }
      >();

      for (const entry of params.dto.permissions) {
        const perm = permByPermId.get(entry.permId);
        if (!perm) {
          throw new DomainException('VALIDATION_ERROR', `Unknown permission ID: ${entry.permId}`);
        }
        deduped.set(perm.permId, {
          permissionId: perm.id,
          permId: perm.permId,
          key: perm.key as PermissionKey,
          defaultScope: entry.scope,
        });
      }

      if (roleRow.code === 'PLATFORM_OWNER') {
        for (const p of allPerms) {
          if (PROTECTED_OWNER_PERMS.has(p.key as PermissionKey) && !deduped.has(p.permId)) {
            deduped.set(p.permId, {
              permissionId: p.id,
              permId: p.permId,
              key: p.key as PermissionKey,
              defaultScope: 'GLOBAL',
            });
          }
        }
      }

      const existingGrants = await tx
        .select({
          permId: permissions.permId,
          key: permissions.key,
          scope: rolePermissions.defaultScope,
        })
        .from(rolePermissions)
        .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
        .where(eq(rolePermissions.roleId, roleRow.id))
        .orderBy(asc(permissions.permId));

      const nextGrants = Array.from(deduped.values()).sort((a, b) =>
        a.permId.localeCompare(b.permId),
      );

      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleRow.id));
      if (nextGrants.length > 0) {
        await tx.insert(rolePermissions).values(
          nextGrants.map((g) => ({
            roleId: roleRow.id,
            permissionId: g.permissionId,
            defaultScope: g.defaultScope,
          })),
        );
      }

      const [holders, admins] = await Promise.all([
        tx
          .select({ userId: userRoles.userId })
          .from(userRoles)
          .where(eq(userRoles.roleId, roleRow.id)),
        tx
          .select({ userId: userRoles.userId })
          .from(userRoles)
          .innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(inArray(roles.code, ['PLATFORM_OWNER', 'PLATFORM_ADMIN'])),
      ]);

      const recipientUserIds = Array.from(
        new Set([...holders.map((h) => h.userId), ...admins.map((a) => a.userId)]),
      );

      await this.auditService?.record(tx, {
        actorUserId: params.principal.userId,
        actorType: 'USER',
        action: 'rbac.role_permissions_updated',
        entityType: 'role',
        entityId: roleRow.id,
        beforeData: {
          roleCode: roleRow.code,
          count: existingGrants.length,
        },
        afterData: {
          roleCode: roleRow.code,
          count: nextGrants.length,
        },
        ipAddress: params.ipAddress,
      });

      const roleDto: RoleMatrixDto = {
        id: roleRow.id,
        code: roleRow.code as RoleCode,
        name: roleRow.name,
        roleCategory: roleRow.roleCategory as RoleCategory,
        isSystem: roleRow.isSystem,
        permissions: nextGrants.map((g) => ({
          permId: g.permId,
          key: g.key,
          scope: g.defaultScope,
        })),
      };

      return { roleDto, recipientUserIds };
    });

    this.invalidateRolePermissionsCache();

    const emitter = this.moduleRef?.get(RealtimeEmitterService, { strict: false });
    await emitter?.emitRbacUpdated(result.recipientUserIds, {
      reason: 'ROLE_PERMISSIONS_UPDATED',
      roleId: result.roleDto.id,
      roleCode: result.roleDto.code,
      tenantId: null,
      updatedAt: new Date().toISOString(),
    });

    return result.roleDto;
  }
}
