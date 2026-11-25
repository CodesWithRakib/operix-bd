import { Inject, Injectable } from '@nestjs/common';
import { COOKIE_ACCESS_TOKEN, HEADER_TENANT_ID, REDIS_REVOKED_SESSION_PREFIX } from '@operix/config';
import type { ScopeType } from '@operix/contracts';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import type { Socket } from 'socket.io';
import {
  conversations,
  staffClientAssignments,
  tenantMembers,
  tenants,
  users,
} from '../core/database/schema/index.js';
import { TenantDbService } from '../core/database/tenant-db.service.js';
import { RedisService } from '../core/redis/redis.module.js';
import { AccessControlService } from '../modules/access-control/access-control.service.js';
import type { AuthenticatedPrincipal } from '../modules/access-control/access-control.types.js';
import { TokenService } from '../modules/auth/token.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCOPE_RANK: Record<ScopeType, number> = {
  GLOBAL: 5,
  TENANT: 4,
  TEAM: 3,
  ASSIGNED: 2,
  OWN: 1,
};

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }
  const prefix = `${encodeURIComponent(name)}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

@Injectable()
export class SocketAuthService {
  constructor(
    @Inject(TokenService) private readonly tokenService: TokenService,
    @Inject(AccessControlService) private readonly accessControl: AccessControlService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {}

  async authenticateSocket(client: Socket): Promise<{
    principal: AuthenticatedPrincipal;
    initialTenantId: string | null;
  } | null> {
    try {
      const handshakeAuth = (client.handshake.auth ?? {}) as Record<string, unknown>;
      const query = (client.handshake.query ?? {}) as Record<string, unknown>;

      const ticket =
        typeof handshakeAuth.ticket === 'string'
          ? handshakeAuth.ticket.trim()
          : typeof query.ticket === 'string'
            ? query.ticket.trim()
            : null;

      const requestedTenantRaw =
        typeof handshakeAuth.tenantId === 'string'
          ? handshakeAuth.tenantId.trim()
          : typeof client.handshake.headers[HEADER_TENANT_ID] === 'string'
            ? client.handshake.headers[HEADER_TENANT_ID].trim()
            : null;

      let userId: string;
      let sessionId: string;
      let tokenVersion: number;
      let authTransport: 'cookie' | 'bearer' = 'bearer';
      let resolvedTenantCandidate: string | null = requestedTenantRaw;

      if (ticket) {
        const claims = await this.tokenService.verifyWsTicket(ticket);
        if (!claims) {
          return null;
        }
        const [userRow] = await this.tenantDb.withSystemBypass((tx) =>
          tx
            .select({ tokenVersion: users.tokenVersion })
            .from(users)
            .where(eq(users.id, claims.sub))
            .limit(1),
        );
        if (!userRow) {
          return null;
        }
        userId = claims.sub;
        sessionId = claims.sid;
        tokenVersion = userRow.tokenVersion;
        if (!resolvedTenantCandidate && claims.tenantId) {
          resolvedTenantCandidate = claims.tenantId;
        }
      } else {
        const cookieToken = parseCookieHeader(client.handshake.headers.cookie, COOKIE_ACCESS_TOKEN);
        const authHeader =
          typeof client.handshake.headers.authorization === 'string'
            ? client.handshake.headers.authorization.trim()
            : undefined;
        const headerBearer =
          authHeader && authHeader.toLowerCase().startsWith('bearer ')
            ? authHeader.slice(7).trim()
            : undefined;
        const authToken =
          typeof handshakeAuth.token === 'string' ? handshakeAuth.token.trim() : undefined;

        const rawJwt = cookieToken || authToken || headerBearer;
        authTransport = cookieToken ? 'cookie' : 'bearer';
        if (!rawJwt) {
          return null;
        }

        const claims = await this.tokenService.verifyAccessToken(rawJwt);
        if (!claims) {
          return null;
        }
        userId = claims.sub;
        sessionId = claims.sid;
        tokenVersion = claims.tv;
      }

      if (await this.redisService.ensureConnected()) {
        const revoked = await this.redisService.client.get(
          `${REDIS_REVOKED_SESSION_PREFIX}${sessionId}`,
        );
        if (revoked === '1') {
          return null;
        }
      }

      const { principal, mfaRequiredByPolicy } = await this.accessControl.resolveSessionPrincipal({
        userId,
        sessionId,
        tokenVersion,
        requestedTenantId: resolvedTenantCandidate,
        authTransport,
      });

      if (mfaRequiredByPolicy && !principal.mfaVerified) {
        return null;
      }

      return {
        principal,
        initialTenantId: principal.activeTenantId,
      };
    } catch {
      return null;
    }
  }

  private getEffectiveInboxReadScope(
    principal: AuthenticatedPrincipal,
    tenantId: string,
  ): ScopeType | null {
    const globalScope = principal.globalPermissions.get('inbox.conversations.read');
    const tenantScope = principal.tenantPermissions.get(tenantId)?.get('inbox.conversations.read');
    if (!globalScope) {
      return tenantScope ?? null;
    }
    if (!tenantScope) {
      return globalScope;
    }
    return SCOPE_RANK[tenantScope] > SCOPE_RANK[globalScope] ? tenantScope : globalScope;
  }

  async authorizeRoomJoin(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId?: string;
  }): Promise<{ allowed: true } | { allowed: false; reason: string }> {
    if (!UUID_REGEX.test(input.tenantId)) {
      return { allowed: false, reason: 'INVALID_TENANT_ID' };
    }
    if (input.conversationId && !UUID_REGEX.test(input.conversationId)) {
      return { allowed: false, reason: 'INVALID_CONVERSATION_ID' };
    }

    const readScope = this.getEffectiveInboxReadScope(input.principal, input.tenantId);
    if (!readScope) {
      return { allowed: false, reason: 'PERMISSION_DENIED' };
    }

    const now = new Date();
    const isGlobalPlatformAdmin = input.principal.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
    );

    const hasTenantAccess = await this.tenantDb.withSystemBypass(async (tx) => {
      const [tenantRow] = await tx
        .select({ id: tenants.id, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);
      if (!tenantRow || tenantRow.status === 'OFFBOARDED') {
        return false;
      }
      if (isGlobalPlatformAdmin) {
        return true;
      }
      if (input.principal.isPlatformStaff) {
        const [assignment] = await tx
          .select({ id: staffClientAssignments.id })
          .from(staffClientAssignments)
          .where(
            and(
              eq(staffClientAssignments.tenantId, input.tenantId),
              eq(staffClientAssignments.userId, input.principal.userId),
              eq(staffClientAssignments.isActive, true),
              lte(staffClientAssignments.startsAt, now),
              or(isNull(staffClientAssignments.endsAt), gt(staffClientAssignments.endsAt, now)),
            ),
          )
          .limit(1);
        return Boolean(assignment);
      }

      const [membership] = await tx
        .select({ id: tenantMembers.id })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, input.tenantId),
            eq(tenantMembers.userId, input.principal.userId),
            eq(tenantMembers.status, 'ACTIVE'),
          ),
        )
        .limit(1);
      return Boolean(membership);
    });

    if (!hasTenantAccess) {
      return { allowed: false, reason: 'TENANT_SCOPE_VIOLATION' };
    }

    if (!input.conversationId) {
      return { allowed: true };
    }

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, input.conversationId!),
            eq(conversations.tenantId, input.tenantId),
          ),
        )
        .limit(1);

      if (!convo) {
        return { allowed: false, reason: 'RESOURCE_NOT_FOUND' } as const;
      }

      if (readScope === 'ASSIGNED' && convo.assignedUserId !== input.principal.userId) {
        return { allowed: false, reason: 'ASSIGNED_SCOPE_DENIED' } as const;
      }

      return { allowed: true } as const;
    });
  }
}
