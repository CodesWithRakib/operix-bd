import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionKey } from '@operix/contracts';
import { DomainException } from '../../../common/errors/domain.exception.js';
import type { AuthenticatedRequest } from '../access-control.types.js';
import {
  ALLOW_PLATFORM_ONLY_KEY,
  IS_PUBLIC_KEY,
  REQUIRED_PERMISSIONS_KEY,
} from '../auth.decorators.js';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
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

    const allowPlatformOnly = this.reflector.getAllAndOverride<boolean>(ALLOW_PLATFORM_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (allowPlatformOnly) {
      const hasPlatformRole = principal.roles.some((r) => r.roleCategory === 'PLATFORM');
      if (!principal.isPlatformStaff || !hasPlatformRole) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Platform staff role required to access this resource.',
        );
      }
    }

    const requiredPermissions =
      this.reflector.getAllAndOverride<PermissionKey[] | undefined>(REQUIRED_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    for (const permKey of requiredPermissions) {
      if (!principal.effectivePermissions.has(permKey)) {
        throw new DomainException(
          'PERMISSION_DENIED',
          `Missing required permission: ${permKey}`,
        );
      }
    }

    return true;
  }
}
