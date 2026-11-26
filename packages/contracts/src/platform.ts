import { z } from 'zod';
import { PLATFORM_ACTION_REASON_MIN_LENGTH } from '@operix/config';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import { ComponentHealthStatusSchema } from './health.js';

export const ProviderHealthStatusSchema = z.enum([
  'UP',
  'DEGRADED',
  'DOWN',
  'UNKNOWN',
  'NOT_CONFIGURED',
]);
export type ProviderHealthStatus = z.infer<typeof ProviderHealthStatusSchema>;

export interface ProviderHealthDto {
  provider: string;
  healthStatus: ProviderHealthStatus;
  configJson: Record<string, unknown>;
  lastCheckedAt: string | null;
  recentWebhookFailures24h: number;
  updatedAt: string;
}

export interface SystemHealthDto {
  app: {
    status: 'UP' | 'DEGRADED' | 'DOWN';
    database: z.infer<typeof ComponentHealthStatusSchema>;
    redis: z.infer<typeof ComponentHealthStatusSchema>;
    r2: z.infer<typeof ComponentHealthStatusSchema>;
    workersActive: number;
    workerNames: string[];
    uptimeSeconds: number;
  };
  providers: ProviderHealthDto[];
  dlqCount24h: number;
  checkedAt: string;
}

export const FeatureFlagKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9_]+$/, 'Feature flag key must match ^[a-z0-9_]+$');

export const ToggleFeatureFlagSchema = z
  .object({
    defaultEnabled: z.boolean().optional(),
    tenantOverrides: z.record(z.string().uuid(), z.boolean()).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();
export type ToggleFeatureFlagDto = z.infer<typeof ToggleFeatureFlagSchema>;

export interface FeatureFlagDto {
  id: string;
  flagKey: string;
  description: string;
  defaultEnabled: boolean;
  tenantOverrides: Record<string, boolean>;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedAt: string;
}

export function evaluateFeatureFlag(input: {
  defaultEnabled: boolean;
  tenantOverrides?: Record<string, boolean> | null;
  tenantId?: string | null;
}): boolean {
  if (input.tenantId && input.tenantOverrides && input.tenantId in input.tenantOverrides) {
    return Boolean(input.tenantOverrides[input.tenantId]);
  }
  return Boolean(input.defaultEnabled);
}

export const JobFailureStatusSchema = z.enum(['DEAD_LETTERED', 'RETRIED', 'RESOLVED']);
export type JobFailureStatus = z.infer<typeof JobFailureStatusSchema>;

export const JobFailuresQuerySchema = OffsetPaginationQuerySchema.extend({
  queueName: z.string().trim().max(80).optional(),
  status: JobFailureStatusSchema.optional(),
  search: z.string().trim().max(120).optional(),
});
export type JobFailuresQueryDto = z.infer<typeof JobFailuresQuerySchema>;

export const RetryJobFailureSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(
        PLATFORM_ACTION_REASON_MIN_LENGTH,
        `Reason must be at least ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters`,
      )
      .max(500),
  })
  .strict();
export type RetryJobFailureDto = z.infer<typeof RetryJobFailureSchema>;

export interface JobFailureDto {
  id: string;
  queueName: string;
  jobId: string;
  jobName: string;
  tenantId: string | null;
  tenantName: string | null;
  payloadSanitized: Record<string, unknown>;
  errorMessage: string;
  attemptsMade: number;
  status: JobFailureStatus;
  retriedBy: string | null;
  retriedByName: string | null;
  retryReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueueDepthDto {
  queueName: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface JobFailuresOverviewDto {
  queues: QueueDepthDto[];
  failures: JobFailureDto[];
}

export const ReplayWebhookSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(
        PLATFORM_ACTION_REASON_MIN_LENGTH,
        `Reason must be at least ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters`,
      )
      .max(500),
  })
  .strict();
export type ReplayWebhookDto = z.infer<typeof ReplayWebhookSchema>;

export const BackupTypeSchema = z.enum(['AUTOMATED_PG', 'RESTORE_DRILL']);
export type BackupType = z.infer<typeof BackupTypeSchema>;

export const BackupStatusSchema = z.enum(['SUCCEEDED', 'FAILED', 'VERIFIED']);
export type BackupStatus = z.infer<typeof BackupStatusSchema>;

export const BackupRecordsQuerySchema = OffsetPaginationQuerySchema.extend({
  backupType: BackupTypeSchema.optional(),
  status: BackupStatusSchema.optional(),
});
export type BackupRecordsQueryDto = z.infer<typeof BackupRecordsQuerySchema>;

export const LogRestoreDrillSchema = z
  .object({
    status: BackupStatusSchema.default('VERIFIED'),
    rpoMinutes: z.coerce.number().int().min(0).max(10080),
    rtoMinutes: z.coerce.number().int().min(0).max(10080),
    notes: z.string().trim().min(PLATFORM_ACTION_REASON_MIN_LENGTH).max(2000),
  })
  .strict();
export type LogRestoreDrillDto = z.infer<typeof LogRestoreDrillSchema>;

export interface BackupRecordDto {
  id: string;
  backupType: BackupType | string;
  status: BackupStatus | string;
  rpoMinutes: number | null;
  rtoMinutes: number | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  notes: string | null;
  executedAt: string;
}

export const UpdatePlatformSettingsSchema = z
  .object({
    maintenanceMode: z.boolean(),
    maintenanceMessage: z.string().trim().max(500).nullable().optional(),
    defaultRetentionDays: z.coerce.number().int().min(30).max(3650),
    reason: z
      .string()
      .trim()
      .min(PLATFORM_ACTION_REASON_MIN_LENGTH)
      .max(500)
      .optional(),
  })
  .strict();
export type UpdatePlatformSettingsDto = z.infer<typeof UpdatePlatformSettingsSchema>;

export interface PlatformSettingsDto {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  defaultRetentionDays: number;
  updatedAt: string;
}

export const UpdateIntegrationConfigSchema = z
  .object({
    healthStatus: ProviderHealthStatusSchema.optional(),
    configJson: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();
export type UpdateIntegrationConfigDto = z.infer<typeof UpdateIntegrationConfigSchema>;

export const SecurityEventsQuerySchema = OffsetPaginationQuerySchema.extend({
  eventType: z.string().trim().max(80).optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
});
export type SecurityEventsQueryDto = z.infer<typeof SecurityEventsQuerySchema>;

export interface SecurityEventDto {
  id: string;
  tenantId: string | null;
  tenantName: string | null;
  userId: string | null;
  userEmail: string | null;
  eventType: string;
  severity: string;
  details: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}
