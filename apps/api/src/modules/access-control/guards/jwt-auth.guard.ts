import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  API_KEY_PREFIX,
  COOKIE_ACCESS_TOKEN,
  HEADER_TENANT_ID,
  REDIS_REVOKED_SESSION_PREFIX,
} from '@operix/config';
import { DomainException } from '../../../common/errors/domain.exception.js';
import { RedisService } from '../../../core/redis/redis.module.js';
import { TokenService } from '../../auth/token.service.js';
import { AccessControlService } from '../access-control.service.js';
import type { AuthenticatedRequest } from '../access-control.types.js';
import { ALLOW_INVALID_TENANT_FALLBACK_KEY, ALLOW_UNVERIFIED_MFA_KEY, IS_PUBLIC_KEY } from '../auth.decorators.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokenService: TokenService,
    @Inject(AccessControlService) private readonly accessControl: AccessControlService,
    @Inject(RedisService) private readonly redisService: RedisService,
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
    const cookieToken = req.cookies?.[COOKIE_ACCESS_TOKEN]?.trim();
    const authHeader = req.header('authorization')?.trim();
    const bearerToken =
      authHeader && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;

    const rawToken = cookieToken || bearerToken;
    const authTransport: 'cookie' | 'bearer' = cookieToken ? 'cookie' : 'bearer';

    if (!rawToken) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Authentication token is required.');
    }

    const paramTenantId = req.params?.tenantId?.trim() || null;
    const headerTenantId = req.header(HEADER_TENANT_ID)?.trim() || null;
    if (paramTenantId && headerTenantId && paramTenantId !== headerTenantId) {
      throw new DomainException(
        'TENANT_SCOPE_VIOLATION',
        'Route tenantId and X-Tenant-Id header must match.',
      );
    }
    const requestedTenantId = paramTenantId ?? headerTenantId;

    if (!cookieToken && rawToken.startsWith(API_KEY_PREFIX)) {
      req.user = await this.accessControl.resolveApiKeyPrincipal({
        rawApiKey: rawToken,
        requestedTenantId,
      });
      return true;
    }

    const claims = await this.tokenService.verifyAccessToken(rawToken);
    if (!claims) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid or expired access token.');
    }

    if (await this.redisService.ensureConnected()) {
      const revokedFlag = await this.redisService.client.get(
        `${REDIS_REVOKED_SESSION_PREFIX}${claims.sid}`,
      );
      if (revokedFlag === '1') {
        throw new DomainException('SESSION_EXPIRED', 'Session has been revoked.');
      }
    }

    const fallbackOnInvalidTenant = Boolean(
      this.reflector.getAllAndOverride<boolean>(ALLOW_INVALID_TENANT_FALLBACK_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );

    const { principal, mfaRequiredByPolicy } = await this.accessControl.resolveSessionPrincipal({
      userId: claims.sub,
      sessionId: claims.sid,
      tokenVersion: claims.tv,
      requestedTenantId,
      authTransport,
      fallbackOnInvalidTenant,
    });

    const allowUnverifiedMfa = this.reflector.getAllAndOverride<boolean>(ALLOW_UNVERIFIED_MFA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (mfaRequiredByPolicy && !principal.mfaVerified && !allowUnverifiedMfa) {
      throw new DomainException(
        'MFA_REQUIRED',
        principal.mfaEnrollmentRequired
          ? 'Two-factor authentication enrollment is required before continuing.'
          : 'Two-factor authentication verification is required.',
        { mfaEnrollmentRequired: principal.mfaEnrollmentRequired },
      );
    }

    req.user = principal;
    return true;
  }
}
