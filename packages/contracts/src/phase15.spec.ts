import { describe, expect, it } from 'vitest';
import {
  buildReportDataCompleteness,
  computeClientGrossContributionMinor,
  computeCodConfirmationRate,
  computeDeliverySuccessRate,
  computeRepeatCustomerRate,
  formatDateInTimezone,
  resolveReportUtcWindow,
} from './reports.js';

describe('Phase 15 Reports Canonical KPI & Asia/Dhaka Window Engine (TEST-067, TEST-068)', () => {
  it('converts Dhaka midnight rollover (23:55 BST vs 00:05 BST next day) to exact UTC window bounds (TEST-067)', () => {
    const window = resolveReportUtcWindow({
      dateFrom: '2026-11-26',
      dateTo: '2026-11-26',
      timezone: 'Asia/Dhaka',
    });

    expect(window.startUtc.toISOString()).toBe('2026-11-25T18:00:00.000Z');
    expect(window.endUtc.toISOString()).toBe('2026-11-26T17:59:59.999Z');

    const beforeMidnightBst = new Date('2026-11-26T23:55:00+06:00');
    const afterMidnightBst = new Date('2026-11-27T00:05:00+06:00');

    expect(formatDateInTimezone(beforeMidnightBst, 'Asia/Dhaka')).toBe('2026-11-26');
    expect(formatDateInTimezone(afterMidnightBst, 'Asia/Dhaka')).toBe('2026-11-27');
    expect(beforeMidnightBst.getTime()).toBeGreaterThanOrEqual(window.startUtc.getTime());
    expect(beforeMidnightBst.getTime()).toBeLessThanOrEqual(window.endUtc.getTime());
    expect(afterMidnightBst.getTime()).toBeGreaterThan(window.endUtc.getTime());
  });

  it('computes Delivery Success Rate excluding IN_TRANSIT/UNKNOWN and generates dataCompleteness warnings (TEST-068)', () => {
    // 18 delivered, 2 returned => 18 / 20 = 90.0%, ignoring 5 IN_TRANSIT and 3 UNKNOWN
    expect(computeDeliverySuccessRate({ delivered: 18, returned: 2 })).toBe(90);
    expect(computeCodConfirmationRate(17, 20)).toBe(85);
    expect(computeRepeatCustomerRate(3, 12)).toBe(25);
    expect(
      computeClientGrossContributionMinor({
        invoicedSaasRevenueMinor: 1_450_000,
        allocatedStaffCostMinor: 420_000,
        directExpensesMinor: 80_000,
      }),
    ).toBe(950_000);

    const completeness = buildReportDataCompleteness({
      unknownShipments: 2,
      pendingCourierSync: 3,
    });
    expect(completeness.isComplete).toBe(false);
    expect(completeness.unknownShipments).toBe(2);
    expect(completeness.pendingCourierSync).toBe(3);
    expect(completeness.warnings).toHaveLength(2);
    expect(completeness.warnings[0]).toContain('UNKNOWN state');
    expect(completeness.warnings[1]).toContain('pending courier tracking sync');
  });
});
