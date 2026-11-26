import { containsProhibitedAdvisoryLabel } from '@operix/contracts';
import { describe, expect, it } from 'vitest';
import { DisabledTelephonyProvider } from '../../integrations/telephony/telephony-provider.interface.js';
import { evaluateAdvisoryRiskFlags } from './risk-advisor.service.js';
import { computeNextAttemptEscalation } from './verification.service.js';

describe('Phase 10 Verification Unit Rules (TEST-025, TEST-026, REQ-030)', () => {
  it('computes PRIOR_RTO_HISTORY, RECENT_DUPLICATE_ORDER, and INCOMPLETE_ADDRESS with zero fraud labels (TEST-025)', () => {
    const cleanFlags = evaluateAdvisoryRiskFlags({
      rtoCount: 0,
      recentUnverifiedOrderCount: 1,
      district: 'Dhaka',
      area: 'Banani',
      addressLine: 'House 24, Road 11, Block F, Banani',
    });
    expect(cleanFlags).toEqual([]);

    const flagged = evaluateAdvisoryRiskFlags({
      rtoCount: 2,
      recentUnverifiedOrderCount: 3,
      district: 'Dhaka',
      area: 'Mirpur',
      addressLine: 'Mirpur 10',
    });

    expect(flagged.map((f) => f.code)).toEqual([
      'PRIOR_RTO_HISTORY',
      'RECENT_DUPLICATE_ORDER',
      'INCOMPLETE_ADDRESS',
    ]);
    for (const flag of flagged) {
      const text = `${flag.label} ${flag.evidence}`;
      expect(containsProhibitedAdvisoryLabel(text)).toBe(false);
    }
  });

  it('triggers escalation exactly when retryable misses hit codMaxAttempts (TEST-026)', () => {
    expect(
      computeNextAttemptEscalation({
        currentAttemptCount: 0,
        maxAttempts: 3,
        outcome: 'NO_ANSWER',
      }),
    ).toEqual({ nextAttemptCount: 1, shouldEscalate: false });

    expect(
      computeNextAttemptEscalation({
        currentAttemptCount: 1,
        maxAttempts: 3,
        outcome: 'BUSY',
      }),
    ).toEqual({ nextAttemptCount: 2, shouldEscalate: false });

    expect(
      computeNextAttemptEscalation({
        currentAttemptCount: 2,
        maxAttempts: 3,
        outcome: 'NO_ANSWER',
      }),
    ).toEqual({ nextAttemptCount: 3, shouldEscalate: true });

    // CONFIRMED on 3rd attempt must not escalate
    expect(
      computeNextAttemptEscalation({
        currentAttemptCount: 2,
        maxAttempts: 3,
        outcome: 'CONFIRMED',
      }),
    ).toEqual({ nextAttemptCount: 3, shouldEscalate: false });
  });

  it('keeps call audio recording disabled by default on DisabledTelephonyProvider (REQ-030)', async () => {
    const provider = new DisabledTelephonyProvider();
    expect(provider.isRecordingEnabled()).toBe(false);
    const callRes = await provider.initiateCall();
    expect(callRes.accepted).toBe(false);
  });
});
