import { describe, expect, it } from 'vitest';
import { CreateQaTemplateSchema } from '@operix/contracts';
import { calculateBusinessMinutes, reconstructSlaTimeline } from './sla-clock.service.js';

const BD_WEEK_SUN_TO_THU_AND_SAT = [
  { dayOfWeek: 0, isOpen: true, openTime: '10:00', closeTime: '22:00' },
  { dayOfWeek: 1, isOpen: true, openTime: '10:00', closeTime: '22:00' },
  { dayOfWeek: 2, isOpen: true, openTime: '10:00', closeTime: '22:00' },
  { dayOfWeek: 3, isOpen: true, openTime: '10:00', closeTime: '22:00' },
  { dayOfWeek: 4, isOpen: true, openTime: '10:00', closeTime: '22:00' },
  { dayOfWeek: 5, isOpen: false, openTime: '10:00', closeTime: '22:00' }, // Friday closed
  { dayOfWeek: 6, isOpen: true, openTime: '10:00', closeTime: '22:00' },
];

describe('Phase 14 Unit Tests — SlaClockService & QA Validators (TEST-055, TEST-056)', () => {
  it('TEST-055: calculates exact 30 business minutes across Thu closing, Fri off-day, Sat BD holiday & Sun opening in Asia/Dhaka', () => {
    // 2026-12-17 is Thursday in Asia/Dhaka (+06:00). 21:45 BST = 15:45 UTC
    // 2026-12-18 is Friday (closed)
    // 2026-12-19 is Saturday (configured BD holiday)
    // 2026-12-20 is Sunday in Asia/Dhaka. 10:15 BST = 04:15 UTC
    const startedAt = new Date('2026-12-17T15:45:00.000Z');
    const resolvedAt = new Date('2026-12-20T04:15:00.000Z');

    const minutes = calculateBusinessMinutes({
      startedAt,
      endAt: resolvedAt,
      businessHours: BD_WEEK_SUN_TO_THU_AND_SAT,
      holidays: ['2026-12-19'],
      timezone: 'Asia/Dhaka',
      useBusinessHours: true,
    });

    expect(minutes).toBe(30);
  });

  it('TEST-055b: subtracts pause intervals accurately and detects WARNING (80%) vs BREACHED (100%) deterministically', () => {
    const startedAt = new Date('2026-12-17T15:45:00.000Z'); // Thu 21:45 BST
    const pausedAt = new Date('2026-12-17T15:50:00.000Z'); // Thu 21:50 BST
    const resumedAt = new Date('2026-12-17T15:55:00.000Z'); // Thu 21:55 BST
    const checkNow = new Date('2026-12-20T04:15:00.000Z'); // Sun 10:15 BST -> 30 - 5 = 25m

    const minutes = calculateBusinessMinutes({
      startedAt,
      endAt: checkNow,
      pauses: [{ pausedAt, resumedAt }],
      businessHours: BD_WEEK_SUN_TO_THU_AND_SAT,
      holidays: ['2026-12-19'],
      timezone: 'Asia/Dhaka',
      useBusinessHours: true,
    });
    expect(minutes).toBe(25);

    const timelineWarning = reconstructSlaTimeline({
      events: [
        { eventType: 'STARTED', occurredAt: startedAt },
        { eventType: 'PAUSED', occurredAt: pausedAt },
        { eventType: 'RESUMED', occurredAt: resumedAt },
      ],
      targetMinutes: 30, // 25/30 = 83% -> WARNING
      businessHours: BD_WEEK_SUN_TO_THU_AND_SAT,
      holidays: ['2026-12-19'],
      timezone: 'Asia/Dhaka',
      useBusinessHours: true,
      now: checkNow,
    });
    expect(timelineWarning.elapsedBusinessMinutes).toBe(25);
    expect(timelineWarning.currentState).toBe('WARNING');

    const timelineBreached = reconstructSlaTimeline({
      events: [{ eventType: 'STARTED', occurredAt: startedAt }],
      targetMinutes: 30,
      businessHours: BD_WEEK_SUN_TO_THU_AND_SAT,
      holidays: ['2026-12-19'],
      timezone: 'Asia/Dhaka',
      useBusinessHours: true,
      now: checkNow,
    });
    expect(timelineBreached.elapsedBusinessMinutes).toBe(30);
    expect(timelineBreached.currentState).toBe('BREACHED');
  });

  it('TEST-056: QA validator enforces sum(criteria.maxScore) === 100 cleanly', () => {
    const bad = CreateQaTemplateSchema.safeParse({
      name: 'Invalid Weighting',
      reviewTarget: 'COD_CALL',
      passThreshold: 80,
      criteria: [
        { key: 'greeting', label: 'Greeting', maxScore: 40 },
        { key: 'total', label: 'Total Repeated', maxScore: 50 },
      ],
    });
    expect(bad.success).toBe(false);
  });
});
