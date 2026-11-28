import { Inject, Injectable } from '@nestjs/common';
import { REDIS_WORKER_HEARTBEAT_PREFIX } from '@operix/config';
import {
  CourierProviderCodeSchema,
  isCourierProviderEnabled,
  type PlatformSettingsDto,
  type ProviderHealthDto,
  type ProviderHealthStatus,
  type SystemHealthDto,
  type UpdateIntegrationConfigDto,
  type UpdatePlatformSettingsDto,
} from '@operix/contracts';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  featureFlags,
  integrationConfigs,
  jobFailures,
  webhookEvents,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { HealthService } from '../health/health.service.js';
import { FeatureFlagsService } from './feature-flags.service.js';

@Injectable()
export class PlatformHealthService {
  constructor(
    @Inject(HealthService) private readonly healthService: HealthService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(FeatureFlagsService) private readonly featureFlagsService: FeatureFlagsService,
  ) {}

  private async scanActiveWorkers(): Promise<string[]> {
    try {
      if (!(await this.redisService.ensureConnected())) {
        return [];
      }
      const keys = await this.redisService.client.keys(`${REDIS_WORKER_HEARTBEAT_PREFIX}*`);
      return keys
        .map((k) => k.replace(REDIS_WORKER_HEARTBEAT_PREFIX, ''))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  async getCompositeHealth(): Promise<SystemHealthDto> {
    const [{ ready, payload }, r2, workerNames, telemetry] = await Promise.all([
      this.healthService.getReady(),
      this.storageService.probeBucketHealth(),
      this.scanActiveWorkers(),
      this.listIntegrations(),
    ]);

    const dlqRow = await this.tenantDb.withSystemBypass(async (tx) => {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [row] = await tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(jobFailures)
        .where(
          and(
            eq(jobFailures.status, 'DEAD_LETTERED'),
            gte(jobFailures.createdAt, since),
          ),
        );
      return row?.cnt ?? 0;
    });

    const appStatus: 'UP' | 'DEGRADED' | 'DOWN' = !ready
      ? 'DOWN'
      : r2 === 'DOWN'
        ? 'DEGRADED'
        : 'UP';

    return {
      app: {
        status: appStatus,
        database: payload.checks.database,
        redis: payload.checks.redis,
        r2,
        workersActive: workerNames.length,
        workerNames,
        uptimeSeconds: Math.round(process.uptime()),
      },
      providers: telemetry.filter((p) => p.provider !== 'PLATFORM_SETTINGS'),
      dlqCount24h: dlqRow,
      checkedAt: new Date().toISOString(),
    };
  }

  async listIntegrations(): Promise<ProviderHealthDto[]> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return this.tenantDb.withSystemBypass(async (tx) => {
      const [configs, failedWebhooks] = await Promise.all([
        tx.select().from(integrationConfigs).orderBy(asc(integrationConfigs.provider)),
        tx
          .select({
            provider: webhookEvents.provider,
            cnt: sql<number>`COUNT(*)::int`,
          })
          .from(webhookEvents)
          .where(and(eq(webhookEvents.status, 'FAILED'), gte(webhookEvents.receivedAt, since)))
          .groupBy(webhookEvents.provider),
      ]);

      const failureCountMap = new Map(failedWebhooks.map((r) => [r.provider, Number(r.cnt)]));

      return configs
        .filter((cfg) => cfg.provider !== 'PLATFORM_SETTINGS')
        .filter(
          (cfg) =>
            !CourierProviderCodeSchema.safeParse(cfg.provider).success ||
            isCourierProviderEnabled(cfg.provider),
        )
        .map((cfg) => ({
          provider: cfg.provider,
          healthStatus: cfg.healthStatus as ProviderHealthStatus,
          configJson: cfg.configJson ?? {},
          lastCheckedAt: cfg.lastCheckedAt?.toISOString() ?? null,
          recentWebhookFailures24h: failureCountMap.get(cfg.provider) ?? 0,
          updatedAt: cfg.updatedAt.toISOString(),
        }));
    });
  }

  async updateIntegration(input: {
    provider: string;
    dto: UpdateIntegrationConfigDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<ProviderHealthDto> {
    const key = input.provider.trim().toUpperCase();
    return this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select()
        .from(integrationConfigs)
        .where(eq(integrationConfigs.provider, key))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', `Integration '${key}' not found.`);
      }

      const now = new Date();
      const [saved] = await tx
        .update(integrationConfigs)
        .set({
          healthStatus: input.dto.healthStatus ?? existing.healthStatus,
          configJson:
            input.dto.configJson !== undefined
              ? { ...(existing.configJson ?? {}), ...input.dto.configJson }
              : existing.configJson,
          lastCheckedAt: now,
          updatedAt: now,
        })
        .where(eq(integrationConfigs.id, existing.id))
        .returning();

      if (!saved) {
        throw new Error('Failed updating integration config');
      }

      await this.auditService.record(tx, {
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'platform.integration_updated',
        entityType: 'integration_config',
        entityId: saved.id,
        beforeData: { healthStatus: existing.healthStatus, configJson: existing.configJson },
        afterData: { healthStatus: saved.healthStatus, configJson: saved.configJson },
        reason: input.dto.reason ?? 'Integration configuration updated',
        ipAddress: input.ipAddress,
      });

      return {
        provider: saved.provider,
        healthStatus: saved.healthStatus as ProviderHealthStatus,
        configJson: saved.configJson ?? {},
        lastCheckedAt: saved.lastCheckedAt?.toISOString() ?? null,
        recentWebhookFailures24h: 0,
        updatedAt: saved.updatedAt.toISOString(),
      };
    });
  }

  async getPlatformSettings(): Promise<PlatformSettingsDto> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select()
        .from(integrationConfigs)
        .where(eq(integrationConfigs.provider, 'PLATFORM_SETTINGS'))
        .limit(1);

      const cfg = (row?.configJson ?? {}) as Record<string, unknown>;
      return {
        maintenanceMode: Boolean(cfg.maintenanceMode ?? false),
        maintenanceMessage:
          typeof cfg.maintenanceMessage === 'string' ? cfg.maintenanceMessage : null,
        defaultRetentionDays:
          typeof cfg.defaultRetentionDays === 'number' ? cfg.defaultRetentionDays : 730,
        updatedAt: row?.updatedAt.toISOString() ?? new Date().toISOString(),
      };
    });
  }

  async updatePlatformSettings(input: {
    dto: UpdatePlatformSettingsDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<PlatformSettingsDto> {
    const savedDto = await this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select()
        .from(integrationConfigs)
        .where(eq(integrationConfigs.provider, 'PLATFORM_SETTINGS'))
        .limit(1);

      const now = new Date();
      const nextJson = {
        maintenanceMode: input.dto.maintenanceMode,
        maintenanceMessage: input.dto.maintenanceMessage ?? null,
        defaultRetentionDays: input.dto.defaultRetentionDays,
      };

      let savedId = existing?.id;
      if (existing) {
        await tx
          .update(integrationConfigs)
          .set({ configJson: nextJson, updatedAt: now, lastCheckedAt: now })
          .where(eq(integrationConfigs.id, existing.id));
      } else {
        const [inserted] = await tx
          .insert(integrationConfigs)
          .values({
            provider: 'PLATFORM_SETTINGS',
            configJson: nextJson,
            healthStatus: 'UP',
            lastCheckedAt: now,
          })
          .returning({ id: integrationConfigs.id });
        savedId = inserted?.id;
      }

      const [flagRow] = await tx
        .select()
        .from(featureFlags)
        .where(eq(featureFlags.flagKey, 'maintenance_mode'))
        .limit(1);

      if (flagRow) {
        await tx
          .update(featureFlags)
          .set({
            defaultEnabled: input.dto.maintenanceMode,
            updatedBy: input.principal.userId,
            updatedAt: now,
          })
          .where(eq(featureFlags.id, flagRow.id));
      }

      await this.auditService.record(tx, {
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'platform.settings_updated',
        entityType: 'integration_config',
        entityId: savedId ?? null,
        beforeData: existing?.configJson ?? {},
        afterData: nextJson,
        reason: input.dto.reason ?? 'Updated global platform governance settings',
        ipAddress: input.ipAddress,
      });

      return {
        ...nextJson,
        updatedAt: now.toISOString(),
      };
    });

    await this.featureFlagsService.invalidateCache('maintenance_mode');
    return savedDto;
  }
}
