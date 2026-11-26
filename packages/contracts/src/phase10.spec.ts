import { describe, expect, it } from 'vitest';
import {
  LogVerificationAttemptSchema,
  containsProhibitedAdvisoryLabel,
  validateFutureCallbackTimestamp,
} from './verification.js';

describe('Phase 10 Verification Contracts', () => {
  it('enforces future callback timestamp when outcome is CALLBACK_REQUESTED', () => {
    const missingCallback = LogVerificationAttemptSchema.safeParse({
      outcome: 'CALLBACK_REQUESTED',
      notes: 'Call after Asr',
    });
    expect(missingCallback.success).toBe(false);

    const validCallback = LogVerificationAttemptSchema.safeParse({
      outcome: 'CALLBACK_REQUESTED',
      callbackAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    expect(validCallback.success).toBe(true);

    const nowMs = Date.parse('2026-11-26T10:00:00.000Z');
    expect(() => validateFutureCallbackTimestamp('2026-11-26T09:59:00.000Z', nowMs)).toThrow(
      /strictly in the future/i,
    );
    expect(() => validateFutureCallbackTimestamp('2026-12-05T10:00:00.000Z', nowMs)).toThrow(
      /more than 7 days/i,
    );
    expect(validateFutureCallbackTimestamp('2026-11-26T12:00:00.000Z', nowMs).toISOString()).toBe(
      '2026-11-26T12:00:00.000Z',
    );
  });

  it('detects prohibited defamatory advisory terms reliably', () => {
    expect(containsProhibitedAdvisoryLabel('1 previous RTO parcel in last 90 days')).toBe(false);
    expect(containsProhibitedAdvisoryLabel('Known fraud risk buyer')).toBe(true);
    expect(containsProhibitedAdvisoryLabel('Potential scammer account')).toBe(true);
  });
});
