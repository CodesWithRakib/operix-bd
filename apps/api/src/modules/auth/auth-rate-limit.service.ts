import { Inject, Injectable, Logger } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception.js';
import { RedisService } from '../../core/redis/redis.module.js';

interface MemoryBucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class AuthRateLimitService {
  private readonly logger = new Logger(AuthRateLimitService.name);
  private readonly memoryBuckets = new Map<string, MemoryBucket>();

  constructor(@Inject(RedisService) private readonly redisService: RedisService) {}

  async consume(params: {
    bucketKey: string;
    maxAttempts: number;
    windowSeconds: number;
  }): Promise<void> {
    if (process.env.NODE_ENV === 'test' && process.env.ENABLE_AUTH_RATE_LIMIT_IN_TEST !== 'true') {
      return;
    }

    const { bucketKey, maxAttempts, windowSeconds } = params;
    const redisKey = `operix:rl:auth:${bucketKey}`;

    if (await this.redisService.ensureConnected()) {
      const count = await this.redisService.client.incr(redisKey);
      if (count === 1) {
        await this.redisService.client.expire(redisKey, windowSeconds);
      }
      if (count > maxAttempts) {
        const ttl = await this.redisService.client.ttl(redisKey);
        this.logger.warn({ bucketKey, count }, 'Auth rate limit exceeded via Redis');
        throw new DomainException(
          'RATE_LIMITED',
          `Too many attempts. Please retry after ${Math.max(ttl, 1)} seconds.`,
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
    if (existing.count > maxAttempts) {
      const retryAfterSeconds = Math.max(Math.ceil((existing.resetAt - now) / 1000), 1);
      throw new DomainException(
        'RATE_LIMITED',
        `Too many attempts. Please retry after ${retryAfterSeconds} seconds.`,
        { retryAfterSeconds },
      );
    }
  }
}
