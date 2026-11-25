import { timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { COOKIE_CSRF_TOKEN, HEADER_CSRF_TOKEN } from '@operix/config';
import { DomainException } from '../../../common/errors/domain.exception.js';
import type { AuthenticatedRequest } from '../access-control.types.js';
import { IS_PUBLIC_KEY } from '../auth.decorators.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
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
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    if (req.user?.authTransport !== 'cookie') {
      return true;
    }

    const cookieToken = req.cookies?.[COOKIE_CSRF_TOKEN]?.trim();
    const headerToken = req.header(HEADER_CSRF_TOKEN)?.trim();

    if (!cookieToken || !headerToken) {
      throw new DomainException('PERMISSION_DENIED', 'Missing CSRF protection token.');
    }

    const a = Buffer.from(cookieToken, 'utf8');
    const b = Buffer.from(headerToken, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new DomainException('PERMISSION_DENIED', 'Invalid CSRF protection token.');
    }

    return true;
  }
}
