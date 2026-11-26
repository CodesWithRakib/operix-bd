import { describe, expect, it } from 'vitest';
import {
  evaluateFeatureFlag,
  FeatureFlagKeySchema,
  LogRestoreDrillSchema,
  ReplayWebhookSchema,
  RetryJobFailureSchema,
  UpdatePlatformSettingsSchema,
} from './platform.js';

describe('Phase 18 Platform Admin & Ops Contracts (TEST-115)', () => {
  it('resolves tenant-specific feature flag override precedence over global default (TEST-115)', () => {
    const tenantA = '11111111-1111-4111-8111-111111111111';
    const tenantB = '22222222-2222-4222-8222-222222222222';

    expect(
      evaluateFeatureFlag({
        defaultEnabled: false,
        tenantOverrides: { [tenantA]: true },
        tenantId: tenantA,
      }),
    ).toBe(true);

    expect(
      evaluateFeatureFlag({
        defaultEnabled: false,
        tenantOverrides: { [tenantA]: true },
        tenantId: tenantB,
      }),
    ).toBe(false);

    expect(
      evaluateFeatureFlag({
        defaultEnabled: true,
        tenantOverrides: { [tenantA]: false },
        tenantId: tenantA,
      }),
    ).toBe(false);
  });

  it('enforces >=10 character operator reasons on job retries, webhook replays, and restore drills', () => {
    expect(RetryJobFailureSchema.safeParse({ reason: 'too short' }).success).toBe(false);
    expect(
      RetryJobFailureSchema.safeParse({ reason: 'Deployed parser hotfix #412' }).success,
    ).toBe(true);

    expect(ReplayWebhookSchema.safeParse({ reason: 'short' }).success).toBe(false);
    expect(
      ReplayWebhookSchema.safeParse({ reason: 'Replaying valid courier tracking webhooks' })
        .success,
    ).toBe(true);

    expect(FeatureFlagKeySchema.safeParse('sms_enabled').success).toBe(true);
    expect(FeatureFlagKeySchema.safeParse('Invalid-Key').success).toBe(false);

    expect(
      LogRestoreDrillSchema.safeParse({
        status: 'VERIFIED',
        rpoMinutes: 5,
        rtoMinutes: 32,
        notes: 'Staging PITR drill verified with full row counts and RLS checks.',
      }).success,
    ).toBe(true);

    expect(
      UpdatePlatformSettingsSchema.safeParse({
        maintenanceMode: true,
        maintenanceMessage: 'Scheduled PostgreSQL index maintenance in progress.',
        defaultRetentionDays: 730,
      }).success,
    ).toBe(true);
  });
});
