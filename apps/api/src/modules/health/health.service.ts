import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ComponentHealthStatus, HealthLiveResponse, HealthReadyResponse } from '@operix/contracts';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { ApiEnvService } from '../../core/config/core-config.module.js';

type CheckStatus = ComponentHealthStatus;

@Injectable()
export class HealthService implements OnModuleDestroy {
  private pgPool: Pool | null = null;

  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {
    if (this.envService.env.DATABASE_URL) {
      this.pgPool = new Pool({
        connectionString: this.envService.env.DATABASE_URL,
        connectionTimeoutMillis: 1500,
        max: 2,
      });
    }
  }

  getLive(): HealthLiveResponse {
    return {
      status: 'ok',
      service: 'operix-api',
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  async getReady(): Promise<{ ready: boolean; payload: HealthReadyResponse }> {
    const [database, redis] = await Promise.all([this.checkPostgres(), this.checkRedis()]);
    const dbOk = database === 'UP' || database === 'NOT_CONFIGURED';
    const redisOk = redis === 'UP';
    const ready = dbOk && redisOk;

    return {
      ready,
      payload: {
        status: ready ? 'ready' : 'degraded',
        checks: { database, redis },
      },
    };
  }

  private async checkPostgres(): Promise<CheckStatus> {
    if (!this.pgPool) {
      return 'NOT_CONFIGURED';
    }
    try {
      await this.pgPool.query('SELECT 1');
      return 'UP';
    } catch {
      return 'DOWN';
    }
  }

  private async checkRedis(): Promise<CheckStatus> {
    const client = new Redis(this.envService.env.REDIS_URL, {
      lazyConnect: true,
      connectTimeout: 1200,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    client.on('error', () => {
      // Handled explicitly via ping try/catch below
    });

    try {
      await client.connect();
      const pong = await client.ping();
      return pong === 'PONG' ? 'UP' : 'DOWN';
    } catch {
      return 'DOWN';
    } finally {
      client.disconnect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
    }
  }
}
