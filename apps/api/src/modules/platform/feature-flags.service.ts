import { Inject, Injectable } from '@nestjs/common';
import {
  FEATURE_FLAG_CACHE_TTL_SECONDS,
  REDIS_FEATURE_FLAG_PREFIX,
} from '@operix/config';
import {
  evaluateFeatureFlag,
  FeatureFlagKeySchema,
  type FeatureFlagDto,
  type ToggleFeatureFlagDto,
} from '@operix/contracts';
import { asc, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { featureFlags, integrationConfigs, users } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

interface CachedFlagState {
  defaultEnabled: boolean;
  tenantOverrides: Record<string, boolean>;
}

@Injectable()
export class FeatureFlagsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {}

  private cacheKey(flagKey: string): string {
    return `${REDIS_FEATURE_FLAG_PREFIX}${flagKey}`;
  }

  async invalidateCache(flagKey: string): Promise<void> {
    try {
      if (await this.redisService.ensureConnected()) {
        await this.redisService.client.del(this.cacheKey(flagKey));
      }
    } catch {
      // Cache invalidation is best-effort; 30s TTL bounds staleness
    }
  }

  async isEnabled(flagKey: string, tenantId?: string | null): Promise<boolean> {
    let state: CachedFlagState | null = null;

    try {
      if (await this.redisService.ensureConnected()) {
        const raw = await this.redisService.client.get(this.cacheKey(flagKey));
        if (raw) {
          state = JSON.parse(raw) as CachedFlagState;
        }
      }
    } catch {
      state = null;
    }

    if (!state) {
      const [row] = await this.tenantDb.withSystemBypass((tx) =>
        tx
          .select({
            defaultEnabled: featureFlags.defaultEnabled,
            tenantOverrides: featureFlags.tenantOverrides,
          })
          .from(featureFlags)
          .where(eq(featureFlags.flagKey, flagKey))
          .limit(1),
      );
      if (!row) {
        return false;
      }
      state = {
        defaultEnabled: row.defaultEnabled,
        tenantOverrides: row.tenantOverrides ?? {},
      };
      try {
        if (await this.redisService.ensureConnected()) {
          await this.redisService.client.set(
            this.cacheKey(flagKey),
            JSON.stringify(state),
            'EX',
            FEATURE_FLAG_CACHE_TTL_SECONDS,
          );
        }
      } catch {
        // Ignore Redis write error in degraded/offline tests
      }
    }

    return evaluateFeatureFlag({
      defaultEnabled: state.defaultEnabled,
      tenantOverrides: state.tenantOverrides,
      tenantId,
    });
  }

  async listFlags(): Promise<FeatureFlagDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx
        .select({
          flag: featureFlags,
          updatedByName: users.fullName,
        })
        .from(featureFlags)
        .leftJoin(users, eq(users.id, featureFlags.updatedBy))
        .orderBy(asc(featureFlags.flagKey));

      return rows.map(({ flag, updatedByName }) => ({
        id: flag.id,
        flagKey: flag.flagKey,
        description: flag.description,
        defaultEnabled: flag.defaultEnabled,
        tenantOverrides: flag.tenantOverrides ?? {},
        updatedBy: flag.updatedBy,
        updatedByName: updatedByName ?? null,
        updatedAt: flag.updatedAt.toISOString(),
      }));
    });
  }

  async updateFlag(input: {
    flagKey: string;
    dto: ToggleFeatureFlagDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<FeatureFlagDto> {
    const parsedKey = FeatureFlagKeySchema.safeParse(input.flagKey);
    if (!parsedKey.success) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid feature flag key format.');
    }

    const updated = await this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select()
        .from(featureFlags)
        .where(eq(featureFlags.flagKey, parsedKey.data))
        .limit(1);

      if (!existing) {
        throw new DomainException(
          'RESOURCE_NOT_FOUND',
          `Feature flag '${parsedKey.data}' not found.`,
        );
      }

      const nextDefault =
        input.dto.defaultEnabled !== undefined
          ? input.dto.defaultEnabled
          : existing.defaultEnabled;
      const nextOverrides =
        input.dto.tenantOverrides !== undefined
          ? input.dto.tenantOverrides
          : (existing.tenantOverrides ?? {});
      const now = new Date();

      const [saved] = await tx
        .update(featureFlags)
        .set({
          defaultEnabled: nextDefault,
          tenantOverrides: nextOverrides,
          updatedBy: input.principal.userId,
          updatedAt: now,
        })
        .where(eq(featureFlags.id, existing.id))
        .returning();

      if (!saved) {
        throw new Error('Failed updating feature flag');
      }

      if (saved.flagKey === 'maintenance_mode') {
        const [settingsRow] = await tx
          .select()
          .from(integrationConfigs)
          .where(eq(integrationConfigs.provider, 'PLATFORM_SETTINGS'))
          .limit(1);
        if (settingsRow) {
          const prevCfg = (settingsRow.configJson ?? {}) as Record<string, unknown>;
          await tx
            .update(integrationConfigs)
            .set({
              configJson: { ...prevCfg, maintenanceMode: nextDefault },
              updatedAt: now,
            })
            .where(eq(integrationConfigs.id, settingsRow.id));
        }
      }

      await this.auditService.record(tx, {
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'platform.flag_updated',
        entityType: 'feature_flag',
        entityId: saved.id,
        beforeData: {
          flagKey: existing.flagKey,
          defaultEnabled: existing.defaultEnabled,
          tenantOverrides: existing.tenantOverrides,
        },
        afterData: {
          flagKey: saved.flagKey,
          defaultEnabled: saved.defaultEnabled,
          tenantOverrides: saved.tenantOverrides,
        },
        reason: input.dto.reason ?? 'Platform feature flag updated',
        ipAddress: input.ipAddress,
      });

      return {
        id: saved.id,
        flagKey: saved.flagKey,
        description: saved.description,
        defaultEnabled: saved.defaultEnabled,
        tenantOverrides: saved.tenantOverrides ?? {},
        updatedBy: saved.updatedBy,
        updatedByName: input.principal.fullName,
        updatedAt: saved.updatedAt.toISOString(),
      };
    });

    await this.invalidateCache(parsedKey.data);
    return updated;
  }
}
