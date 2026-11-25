import { describe, expect, it } from 'vitest';
import {
  ClientRoleCodeSchema,
  CreateLeadSchema,
  UpdateLeadSchema,
  computeCacMinor,
  computeQuotaUtilization,
  isValidLeadStageTransition,
  isValidSubscriptionTransition,
} from './index.js';

describe('@operix/contracts Phase 04 CRM, Onboarding, Subscriptions & Marketing rules', () => {
  it('[TEST-002] enforces valid lead stage transitions and requires lostReason for LOST', () => {
    expect(isValidLeadStageTransition('NEW', 'CONTACTED')).toBe(true);
    expect(isValidLeadStageTransition('NEW', 'WON')).toBe(false);
    expect(isValidLeadStageTransition('PROPOSAL', 'WON')).toBe(true);
    expect(isValidLeadStageTransition('WON', 'NEW')).toBe(false);

    expect(UpdateLeadSchema.safeParse({ stage: 'LOST' }).success).toBe(false);
    expect(UpdateLeadSchema.safeParse({ stage: 'LOST', lostReason: 'Budget too small' }).success).toBe(
      true,
    );
  });

  it('[TEST-001] normalizes BD mobile phone inside CreateLeadSchema', () => {
    const parsed = CreateLeadSchema.parse({
      businessName: 'Sundarban Fashion',
      ownerName: 'Mehedi Hasan',
      phone: '01712-345678',
      niche: 'Apparel',
    });
    expect(parsed.phone).toBe('+8801712345678');
  });

  it('[TEST-008] validates subscription state transitions and quota threshold alerts cleanly', () => {
    expect(isValidSubscriptionTransition('TRIAL', 'ACTIVE')).toBe(true);
    expect(isValidSubscriptionTransition('CANCELLED', 'ACTIVE')).toBe(false);

    expect(computeQuotaUtilization(79, 100).warningLevel).toBe('OK');
    expect(computeQuotaUtilization(80, 100).warningLevel).toBe('WARNING_80');
    expect(computeQuotaUtilization(100, 100).warningLevel).toBe('LIMIT_100');
  });

  it('[TEST-050 / TEST-061] restricts ClientRoleCodeSchema strictly to CLIENT_* roles', () => {
    expect(ClientRoleCodeSchema.safeParse('CLIENT_MANAGER').success).toBe(true);
    expect(ClientRoleCodeSchema.safeParse('PLATFORM_ADMIN').success).toBe(false);
    expect(ClientRoleCodeSchema.safeParse('OPERATIONS_EXECUTIVE').success).toBe(false);
  });

  it('[TEST-079] calculates CAC minor units safely without NaN or Infinity', () => {
    expect(computeCacMinor(500000, 0)).toBeNull();
    expect(computeCacMinor(500000, 2)).toBe(250000);
  });
});
