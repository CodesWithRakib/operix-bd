import { Inject, Injectable } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.module.js';

/**
 * Short-lived, single-use OAuth records. Redis is authoritative; the in-process map is
 * used only while Redis is unreachable.
 */
@Injectable()
export class OAuthEphemeralStore {
  private readonly fallback = new Map<string, { raw: string; expiresAtMs: number }>();

  constructor(@Inject(RedisService) private readonly redisService: RedisService) {}

  async put<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const raw = JSON.stringify(value);
    if (await this.redisService.ensureConnected()) {
      await this.redisService.client.set(key, raw, 'EX', ttlSeconds);
      return;
    }
    this.fallback.set(key, { raw, expiresAtMs: Date.now() + ttlSeconds * 1000 });
  }

  async peek<T>(key: string): Promise<T | null> {
    if (await this.redisService.ensureConnected()) {
      const raw = await this.redisService.client.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    }
    const entry = this.fallback.get(key);
    if (!entry || Date.now() > entry.expiresAtMs) {
      this.fallback.delete(key);
      return null;
    }
    return JSON.parse(entry.raw) as T;
  }

  /** Reads and removes a record. Only one concurrent caller receives it. */
  async consume<T>(key: string): Promise<T | null> {
    const value = await this.peek<T>(key);
    if (value === null) {
      return null;
    }
    if (await this.redisService.ensureConnected()) {
      return (await this.redisService.client.del(key)) === 1 ? value : null;
    }
    return this.fallback.delete(key) ? value : null;
  }
}
