import { Inject, Injectable, Optional } from '@nestjs/common';
import type { CourierProviderCode } from '@operix/contracts';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { DomainException } from '../../common/errors/domain.exception.js';
import type {
  CourierHttpFetch,
  CourierProviderAdapter,
} from '../../integrations/couriers/courier-provider.interface.js';
import { defaultCourierHttpFetch } from '../../integrations/couriers/http-courier-base.adapter.js';
import { ManualCourierAdapter } from '../../integrations/couriers/manual.adapter.js';
import { PaperflyAdapter } from '../../integrations/couriers/paperfly.adapter.js';
import { PathaoAdapter } from '../../integrations/couriers/pathao.adapter.js';
import { RedxAdapter } from '../../integrations/couriers/redx.adapter.js';
import { SteadfastAdapter } from '../../integrations/couriers/steadfast.adapter.js';

@Injectable()
export class CourierRegistryService {
  private readonly adapters: Record<CourierProviderCode, CourierProviderAdapter>;
  private httpFetchOverride: CourierHttpFetch | null = null;

  private readonly pathaoAdapter: PathaoAdapter;

  constructor(
    @Optional() @Inject(ApiEnvService) envService?: ApiEnvService,
    @Optional() @Inject(RedisService) redisService?: RedisService,
  ) {
    this.pathaoAdapter = new PathaoAdapter(envService, redisService);
    this.adapters = {
      STEADFAST: new SteadfastAdapter(envService),
      PATHAO: this.pathaoAdapter,
      REDX: new RedxAdapter(),
      PAPERFLY: new PaperflyAdapter(),
      MANUAL: new ManualCourierAdapter(),
    };
  }

  getPathaoAdapter(): PathaoAdapter {
    return this.pathaoAdapter;
  }

  getAdapter(code: CourierProviderCode): CourierProviderAdapter {
    const adapter = this.adapters[code];
    if (!adapter) {
      throw new DomainException('VALIDATION_ERROR', `Unsupported courier provider code: ${code}`);
    }
    return adapter;
  }

  setHttpFetcherForTesting(fetcher: CourierHttpFetch | null): void {
    this.httpFetchOverride = fetcher;
  }

  getHttpFetcher(): CourierHttpFetch {
    return this.httpFetchOverride ?? defaultCourierHttpFetch;
  }
}
