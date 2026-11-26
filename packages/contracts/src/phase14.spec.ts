import { describe, expect, it } from 'vitest';
import {
  CreateQaTemplateSchema,
  OverrideSlaSchema,
  SubmitQaReviewSchema,
  UpsertSlaPolicySchema,
} from './quality.js';

describe('Phase 14 Contracts — QA & SLA (TEST-056 schema guards)', () => {
  it('enforces checklist criteria maxScore sum === 100 and rejects malformed sums', () => {
    const invalid = CreateQaTemplateSchema.safeParse({
      name: 'Inbox Greeting & Policy Check',
      reviewTarget: 'CONVERSATION',
      passThreshold: 80,
      criteria: [
        { key: 'greeting_tone', label: 'Polite Greeting', maxScore: 30, criticalFail: false },
        { key: 'fee_disclosure', label: 'Delivery Fee Disclosed', maxScore: 50, criticalFail: true },
      ],
    });
    expect(invalid.success).toBe(false);

    const valid = CreateQaTemplateSchema.safeParse({
      name: 'Inbox Greeting & Policy Check',
      reviewTarget: 'CONVERSATION',
      passThreshold: 80,
      criteria: [
        { key: 'greeting_tone', label: 'Polite Greeting', maxScore: 30, criticalFail: false },
        { key: 'fee_disclosure', label: 'Delivery Fee Disclosed', maxScore: 70, criticalFail: true },
      ],
    });
    expect(valid.success).toBe(true);
  });

  it('validates SLA policy integer targets > 0, override reason >= 10 chars, and review bounds', () => {
    expect(
      UpsertSlaPolicySchema.safeParse({
        targetType: 'INBOX_FRT',
        priority: 'HIGH',
        firstResponseMinutes: 0,
        resolutionMinutes: 60,
      }).success,
    ).toBe(false);

    expect(
      OverrideSlaSchema.safeParse({
        entityType: 'conversation',
        entityId: '11111111-1111-4111-8111-111111111111',
        action: 'PAUSE',
        reason: 'too short',
      }).success,
    ).toBe(false);

    expect(
      OverrideSlaSchema.safeParse({
        entityType: 'conversation',
        entityId: '11111111-1111-4111-8111-111111111111',
        action: 'OVERRIDE',
        reason: 'Carrier outage confirmed across Dhaka hub during rush hour',
      }).success,
    ).toBe(true);

    expect(
      SubmitQaReviewSchema.safeParse({
        checklistId: '11111111-1111-4111-8111-111111111111',
        targetType: 'CONVERSATION',
        targetId: '22222222-2222-4222-8222-222222222222',
        items: [{ criterionKey: 'fee_disclosure', score: 50 }],
        severity: 'MEDIUM',
        createReworkTask: true,
      }).success,
    ).toBe(true);
  });
});
