import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ApiEnvService } from '../config/core-config.module.js';

@Injectable()
export class BlindIndexService {
  private readonly pepper: string;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    this.pepper = envService.env.BLIND_INDEX_PEPPER;
  }

  /**
   * Produces a deterministic 64-char hex HMAC-SHA256 blind index scoped to a tenant,
   * ensuring Tenant A and Tenant B cannot correlate identical phone numbers.
   */
  computeTenantScopedHash(tenantId: string, normalizedValue: string): string {
    return createHmac('sha256', this.pepper)
      .update(`${tenantId}:${normalizedValue}`)
      .digest('hex');
  }
}
