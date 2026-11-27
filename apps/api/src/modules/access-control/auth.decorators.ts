import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { PermissionKey, UsageMetricKey } from '@operix/contracts';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
  TenantContextData,
} from './access-control.types.js';

export const IS_PUBLIC_KEY = 'operix:auth:is_public';
export const ALLOW_PLATFORM_ONLY_KEY = 'operix:auth:platform_only';
export const ALLOW_UNVERIFIED_MFA_KEY = 'operix:auth:allow_unverified_mfa';
export const ALLOW_INVALID_TENANT_FALLBACK_KEY = 'operix:auth:allow_invalid_tenant_fallback';
export const REQUIRED_PERMISSIONS_KEY = 'operix:auth:required_permissions';
export const REQUIRE_TENANT_SCOPE_KEY = 'operix:auth:require_tenant_scope';
export const REQUIRE_ENTITLEMENT_KEY = 'operix:auth:require_entitlement';

export interface EntitlementRequirement {
  featureKey?: string;
  quotaMetric?: UsageMetricKey;
  allowDuringSuspendedBilling?: boolean;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const AllowPlatformOnly = () => SetMetadata(ALLOW_PLATFORM_ONLY_KEY, true);
export const AllowUnverifiedMfa = () => SetMetadata(ALLOW_UNVERIFIED_MFA_KEY, true);
export const AllowInvalidTenantFallback = () => SetMetadata(ALLOW_INVALID_TENANT_FALLBACK_KEY, true);
export const RequireTenantScope = () => SetMetadata(REQUIRE_TENANT_SCOPE_KEY, true);
export const RequireEntitlement = (requirement: EntitlementRequirement) =>
  SetMetadata(REQUIRE_ENTITLEMENT_KEY, requirement);
export const RequirePermissions = (...permissions: PermissionKey[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) {
      throw new Error('CurrentUser decorator accessed without authenticated request');
    }
    return req.user;
  },
);

export const TenantContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantContextData => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.tenantContext) {
      throw new Error('TenantContext decorator accessed without resolved tenant context');
    }
    return req.tenantContext;
  },
);
