import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { PermissionKey } from '@operix/contracts';
import type { AuthenticatedPrincipal, AuthenticatedRequest } from './access-control.types.js';

export const IS_PUBLIC_KEY = 'operix:auth:is_public';
export const ALLOW_PLATFORM_ONLY_KEY = 'operix:auth:platform_only';
export const ALLOW_UNVERIFIED_MFA_KEY = 'operix:auth:allow_unverified_mfa';
export const REQUIRED_PERMISSIONS_KEY = 'operix:auth:required_permissions';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const AllowPlatformOnly = () => SetMetadata(ALLOW_PLATFORM_ONLY_KEY, true);
export const AllowUnverifiedMfa = () => SetMetadata(ALLOW_UNVERIFIED_MFA_KEY, true);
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
