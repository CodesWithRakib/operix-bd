import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ApiEnvService } from '../config/core-config.module.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    this.client = new Redis(envService.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      retryStrategy: (times) => (times <= 2 ? 250 : null),
    });
    this.client.on('error', () => {
      // Errors handled explicitly by callers / health checks
    });
  }

  async ensureConnected(): Promise<boolean> {
    try {
      if (this.client.status === 'ready') {
        return true;
      }
      if (this.client.status === 'wait') {
        await this.client.connect();
      }
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async acquireLock(lockKey: string, ttlMs: number): Promise<string | null> {
    const token = crypto.randomUUID();
    const ok = await this.ensureConnected();
    if (!ok) {
      return null;
    }
    const res = await this.client.set(lockKey, token, 'PX', ttlMs, 'NX');
    return res === 'OK' ? token : null;
  }

  async releaseLock(lockKey: string, token: string): Promise<void> {
    const lua = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
    try {
      await this.client.eval(lua, 1, lockKey, token);
    } catch {
      // Lock will naturally expire at ttlMs if Redis became temporarily unreachable
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'wait' && this.client.status !== 'end') {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
    }
  }
}

@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class RedisModule {}
