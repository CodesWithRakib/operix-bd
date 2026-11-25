import { Inject, Injectable } from '@nestjs/common';
import {
  REDIS_WIDGET_RATE_LIMIT_PREFIX,
  WIDGET_VISITOR_JWT_TTL_SECONDS,
} from '@operix/config';
import { jwtVerify, SignJWT } from 'jose';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { RedisService } from '../../core/redis/redis.module.js';

export interface WidgetVisitorPrincipal {
  visitorId: string;
  visitorTokenId: string;
  tenantId: string;
  conversationId: string | null;
  displayName: string | null;
  role: 'WIDGET_VISITOR';
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class WidgetTokenService {
  private readonly signingKey: Uint8Array;
  private readonly memoryBuckets = new Map<string, MemoryBucket>();

  constructor(
    @Inject(ApiEnvService) envService: ApiEnvService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {
    this.signingKey = new TextEncoder().encode(envService.env.WIDGET_VISITOR_JWT_SECRET);
  }

  async signVisitorJwt(input: {
    visitorId: string;
    visitorTokenId: string;
    tenantId: string;
    conversationId: string | null;
    displayName: string | null;
  }): Promise<string> {
    return new SignJWT({
      visitorId: input.visitorId,
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      displayName: input.displayName,
      role: 'WIDGET_VISITOR',
      type: 'widget_visitor',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(input.visitorTokenId)
      .setIssuedAt()
      .setExpirationTime(`${WIDGET_VISITOR_JWT_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  async verifyVisitorJwt(token: string): Promise<WidgetVisitorPrincipal | null> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, { algorithms: ['HS256'] });
      if (
        payload.type !== 'widget_visitor' ||
        payload.role !== 'WIDGET_VISITOR' ||
        typeof payload.sub !== 'string' ||
        typeof payload.visitorId !== 'string' ||
        typeof payload.tenantId !== 'string'
      ) {
        return null;
      }

      return {
        visitorId: payload.visitorId,
        visitorTokenId: payload.sub,
        tenantId: payload.tenantId,
        conversationId: typeof payload.conversationId === 'string' ? payload.conversationId : null,
        displayName: typeof payload.displayName === 'string' ? payload.displayName : null,
        role: 'WIDGET_VISITOR',
      };
    } catch {
      return null;
    }
  }

  async consumeRateLimit(params: {
    bucketKey: string;
    maxRequests: number;
    windowSeconds: number;
  }): Promise<void> {
    const { bucketKey, maxRequests, windowSeconds } = params;
    const redisKey = `${REDIS_WIDGET_RATE_LIMIT_PREFIX}${bucketKey}`;

    if (await this.redisService.ensureConnected()) {
      const count = await this.redisService.client.incr(redisKey);
      if (count === 1) {
        await this.redisService.client.expire(redisKey, windowSeconds);
      }
      if (count > maxRequests) {
        const ttl = await this.redisService.client.ttl(redisKey);
        throw new DomainException(
          'RATE_LIMITED',
          `Widget rate limit exceeded. Please wait ${Math.max(ttl, 1)}s before sending more messages.`,
          { retryAfterSeconds: Math.max(ttl, 1) },
        );
      }
      return;
    }

    const now = Date.now();
    const existing = this.memoryBuckets.get(redisKey);
    if (!existing || existing.resetAt <= now) {
      this.memoryBuckets.set(redisKey, { count: 1, resetAt: now + windowSeconds * 1000 });
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSeconds = Math.max(Math.ceil((existing.resetAt - now) / 1000), 1);
      throw new DomainException(
        'RATE_LIMITED',
        `Widget rate limit exceeded. Please wait ${retryAfterSeconds}s before sending more messages.`,
        { retryAfterSeconds },
      );
    }
  }
}
