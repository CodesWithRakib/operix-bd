import { Inject, Injectable } from '@nestjs/common';
import type { ComponentHealthStatus, HealthLiveResponse, HealthReadyResponse } from '@operix/contracts';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';

type CheckStatus = ComponentHealthStatus;

@Injectable()
export class HealthService {
  constructor(
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {}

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
    if (!this.envService.env.DATABASE_URL) {
      return 'NOT_CONFIGURED';
    }
    try {
      return (await this.tenantDb.ping()) ? 'UP' : 'DOWN';
    } catch {
      return 'DOWN';
    }
  }

  private async checkRedis(): Promise<CheckStatus> {
    try {
      return (await this.redisService.ensureConnected()) ? 'UP' : 'DOWN';
    } catch {
      return 'DOWN';
    }
  }
}
