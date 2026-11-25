import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  MFA_CHALLENGE_TTL_SECONDS,
  REDIS_WS_TICKET_PREFIX,
  WS_TICKET_TTL_SECONDS,
} from '@operix/config';
import { jwtVerify, SignJWT } from 'jose';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { RedisService } from '../../core/redis/redis.module.js';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  tv: number;
  mfa: boolean;
  isStaff: boolean;
  jti: string;
  type: 'access';
}

export interface MfaChallengeClaims {
  sub: string;
  sid: string;
  type: 'mfa_challenge';
}

export interface WsTicketClaims {
  sub: string;
  sid: string;
  tenantId: string | null;
  jti: string;
  type: 'ws_ticket';
}

@Injectable()
export class TokenService {
  private readonly signingKey: Uint8Array;

  constructor(
    @Inject(ApiEnvService) envService: ApiEnvService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {
    this.signingKey = new TextEncoder().encode(envService.env.JWT_ACCESS_SECRET);
  }

  generateOpaqueToken(): string {
    return randomBytes(32).toString('base64url');
  }

  hashOpaqueToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  async signAccessToken(input: {
    sub: string;
    sid: string;
    tv: number;
    mfa: boolean;
    isStaff: boolean;
  }): Promise<string> {
    return new SignJWT({
      sid: input.sid,
      tv: input.tv,
      mfa: input.mfa,
      isStaff: input.isStaff,
      type: 'access',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(input.sub)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, { algorithms: ['HS256'] });
      if (
        payload.type !== 'access' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        typeof payload.tv !== 'number' ||
        typeof payload.mfa !== 'boolean' ||
        typeof payload.isStaff !== 'boolean' ||
        typeof payload.jti !== 'string'
      ) {
        return null;
      }
      return {
        sub: payload.sub,
        sid: payload.sid,
        tv: payload.tv,
        mfa: payload.mfa,
        isStaff: payload.isStaff,
        jti: payload.jti,
        type: 'access',
      };
    } catch {
      return null;
    }
  }

  async signMfaChallengeToken(input: { sub: string; sid: string }): Promise<string> {
    return new SignJWT({
      sid: input.sid,
      type: 'mfa_challenge',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(input.sub)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${MFA_CHALLENGE_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  async verifyMfaChallengeToken(token: string): Promise<MfaChallengeClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, { algorithms: ['HS256'] });
      if (
        payload.type !== 'mfa_challenge' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string'
      ) {
        return null;
      }
      return { sub: payload.sub, sid: payload.sid, type: 'mfa_challenge' };
    } catch {
      return null;
    }
  }

  async issueWsTicket(input: {
    sub: string;
    sid: string;
    tenantId: string | null;
  }): Promise<string> {
    const jti = randomUUID();
    const ticket = await new SignJWT({
      sid: input.sid,
      tenantId: input.tenantId,
      type: 'ws_ticket',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(input.sub)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${WS_TICKET_TTL_SECONDS}s`)
      .sign(this.signingKey);

    if (await this.redisService.ensureConnected()) {
      await this.redisService.client.set(
        `${REDIS_WS_TICKET_PREFIX}${jti}`,
        input.sub,
        'EX',
        WS_TICKET_TTL_SECONDS,
      );
    }

    return ticket;
  }

  async verifyWsTicket(ticket: string): Promise<WsTicketClaims | null> {
    try {
      const { payload } = await jwtVerify(ticket, this.signingKey, { algorithms: ['HS256'] });
      if (
        payload.type !== 'ws_ticket' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        typeof payload.jti !== 'string'
      ) {
        return null;
      }

      if (await this.redisService.ensureConnected()) {
        const consumed = await this.redisService.client.del(`${REDIS_WS_TICKET_PREFIX}${payload.jti}`);
        if (consumed !== 1) {
          return null;
        }
      }

      return {
        sub: payload.sub,
        sid: payload.sid,
        tenantId: typeof payload.tenantId === 'string' ? payload.tenantId : null,
        jti: payload.jti,
        type: 'ws_ticket',
      };
    } catch {
      return null;
    }
  }
}
