import { describe, expect, it } from 'vitest';
import {
  CorrectAttendanceSchema,
  CreateLeaveSchema,
  doLeaveRangesOverlap,
  hasShiftLeaveConflict,
  isAssignmentWindowActive,
  validateLeaveDateRange,
} from './index.js';

describe('Phase 13 Workforce & Tasks Contracts (TEST-049, TEST-050)', () => {
  it('TEST-049: validates leave date ordering, overlap detection, and attendance correction reason length', () => {
    expect(validateLeaveDateRange('2026-12-01', '2026-12-03').valid).toBe(true);
    expect(validateLeaveDateRange('2026-12-05', '2026-12-03').valid).toBe(false);

    const badLeave = CreateLeaveSchema.safeParse({
      leaveType: 'ANNUAL',
      startDate: '2026-12-10',
      endDate: '2026-12-08',
      reason: 'Family travel outside Dhaka',
    });
    expect(badLeave.success).toBe(false);

    expect(doLeaveRangesOverlap('2026-12-01', '2026-12-05', '2026-12-04', '2026-12-06')).toBe(true);
    expect(doLeaveRangesOverlap('2026-12-01', '2026-12-03', '2026-12-04', '2026-12-06')).toBe(false);

    expect(
      hasShiftLeaveConflict('2026-12-02', [
        { status: 'APPROVED', startDate: '2026-12-01', endDate: '2026-12-03' },
      ]),
    ).toBe(true);
    expect(
      hasShiftLeaveConflict('2026-12-02', [
        { status: 'PENDING', startDate: '2026-12-01', endDate: '2026-12-03' },
      ]),
    ).toBe(false);

    const shortReason = CorrectAttendanceSchema.safeParse({ correctionReason: 'fix' });
    expect(shortReason.success).toBe(false);
    const okReason = CorrectAttendanceSchema.safeParse({
      correctionReason: 'Adjusted after supervisor biometric verification',
      status: 'ADJUSTED',
    });
    expect(okReason.success).toBe(true);
  });

  it('TEST-050: denies expired, inactive, and not-yet-started assignment windows', () => {
    const now = new Date('2026-11-26T12:00:00.000Z');

    expect(
      isAssignmentWindowActive(
        {
          isActive: true,
          startsAt: new Date('2026-11-01T00:00:00.000Z'),
          endsAt: null,
        },
        now,
      ),
    ).toBe(true);

    expect(
      isAssignmentWindowActive(
        {
          isActive: true,
          startsAt: new Date('2026-11-01T00:00:00.000Z'),
          endsAt: new Date('2026-11-25T23:59:59.000Z'),
        },
        now,
      ),
    ).toBe(false);

    expect(
      isAssignmentWindowActive(
        {
          isActive: true,
          startsAt: new Date('2026-11-27T00:00:00.000Z'),
          endsAt: null,
        },
        now,
      ),
    ).toBe(false);

    expect(
      isAssignmentWindowActive(
        {
          isActive: false,
          startsAt: new Date('2026-11-01T00:00:00.000Z'),
          endsAt: null,
        },
        now,
      ),
    ).toBe(false);
  });
});
