import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HEADER_TENANT_ID } from '@operix/config';
import { and, eq } from 'drizzle-orm';
import { DomainException } from '../errors/domain.exception.js';
import { hasStaffTenantAccess } from '../helpers/staff-tenant-access.helper.js';
import {
  tenantMembers,
  tenants,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type {
  AuthenticatedRequest,
  TenantContextData,
} from '../../modules/access-control/access-control.types.js';
import {
  ALLOW_PLATFORM_ONLY_KEY,
  IS_PUBLIC_KEY,
  REQUIRE_TENANT_SCOPE_KEY,
} from '../../modules/access-control/auth.decorators.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class TenantMembershipGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = req.user;
    if (!principal) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Authenticated user required.');
    }

    const requireTenantScope = this.reflector.getAllAndOverride<boolean>(REQUIRE_TENANT_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const allowPlatformOnly = this.reflector.getAllAndOverride<boolean>(ALLOW_PLATFORM_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const paramTenantId = req.params?.tenantId?.trim() || null;
    const headerTenantId = req.header(HEADER_TENANT_ID)?.trim() || null;

    if (paramTenantId && headerTenantId && paramTenantId !== headerTenantId) {
      throw new DomainException(
        'TENANT_SCOPE_VIOLATION',
        'Path tenantId and X-Tenant-Id header must match.',
      );
    }

    const candidateTenantId = paramTenantId ?? headerTenantId ?? principal.activeTenantId;

    if (!candidateTenantId) {
      if (requireTenantScope && !allowPlatformOnly) {
        throw new DomainException(
          'TENANT_SCOPE_VIOLATION',
          'Active tenant context (X-Tenant-Id or tenantId) is required.',
        );
      }
      return true;
    }

    if (!UUID_REGEX.test(candidateTenantId)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Invalid tenant identifier format.');
    }

    const preloadedContext = principal.resolvedTenantContexts?.get(candidateTenantId);
    if (preloadedContext) {
      req.tenantContext = preloadedContext;
      return true;
    }

    const isGlobalPlatformAdmin = principal.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
    );

    const now = new Date();
    const tenantContext = await this.tenantDb.withSystemBypass(async (tx): Promise<TenantContextData> => {
      const [tenantRow] = await tx
        .select({
          id: tenants.id,
          slug: tenants.slug,
          name: tenants.name,
          status: tenants.status,
        })
        .from(tenants)
        .where(eq(tenants.id, candidateTenantId))
        .limit(1);

      if (!tenantRow) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Target tenant does not exist.');
      }

      if (principal.isApiKey) {
        if (principal.apiKeyTenantId !== null && principal.apiKeyTenantId !== candidateTenantId) {
          throw new DomainException(
            'TENANT_SCOPE_VIOLATION',
            'API key is not authorized for this tenant.',
          );
        }
        return {
          tenantId: tenantRow.id,
          tenantSlug: tenantRow.slug,
          tenantName: tenantRow.name,
          tenantStatus: tenantRow.status,
          accessSource: principal.apiKeyTenantId === null ? 'PLATFORM_GLOBAL_ADMIN' : 'CLIENT_MEMBER',
        };
      }

      if (isGlobalPlatformAdmin) {
        return {
          tenantId: tenantRow.id,
          tenantSlug: tenantRow.slug,
          tenantName: tenantRow.name,
          tenantStatus: tenantRow.status,
          accessSource: 'PLATFORM_GLOBAL_ADMIN',
        };
      }

      if (principal.isPlatformStaff) {
        const permitted = await hasStaffTenantAccess(tx, principal.userId, candidateTenantId, now);

        if (!permitted) {
          throw new DomainException(
            'TENANT_SCOPE_VIOLATION',
            'Staff user lacks an active assignment to this tenant.',
          );
        }

        return {
          tenantId: tenantRow.id,
          tenantSlug: tenantRow.slug,
          tenantName: tenantRow.name,
          tenantStatus: tenantRow.status,
          accessSource: 'STAFF_ASSIGNMENT',
        };
      }

      const [membership] = await tx
        .select({ id: tenantMembers.id })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.userId, principal.userId),
            eq(tenantMembers.tenantId, candidateTenantId),
            eq(tenantMembers.status, 'ACTIVE'),
          ),
        )
        .limit(1);

      if (!membership) {
        throw new DomainException(
          'TENANT_SCOPE_VIOLATION',
          'Client user does not have active membership in this tenant.',
        );
      }

      return {
        tenantId: tenantRow.id,
        tenantSlug: tenantRow.slug,
        tenantName: tenantRow.name,
        tenantStatus: tenantRow.status,
        accessSource: 'CLIENT_MEMBER',
      };
    });

    req.tenantContext = tenantContext;
    return true;
  }
}
