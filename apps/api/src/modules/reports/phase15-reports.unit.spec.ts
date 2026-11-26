import { describe, expect, it } from 'vitest';
import { CreateReportExportSchema, ReportQuerySchema } from '@operix/contracts';
import { KpiDefinitionsService } from './kpi-definitions.service.js';
import type { TenantDbService } from '../../core/database/tenant-db.service.js';

describe('Phase 15 Unit Tests — KpiDefinitionsService & Report Validators (TEST-067, TEST-068)', () => {
  const kpiService = new KpiDefinitionsService({} as TenantDbService);

  it('TEST-067: resolves Asia/Dhaka midnight boundary window accurately across 23:55 vs 00:05 BST', () => {
    const window = kpiService.resolveWindow({
      dateFrom: '2026-11-26',
      dateTo: '2026-11-26',
      timezone: 'Asia/Dhaka',
    });

    expect(window.timezone).toBe('Asia/Dhaka');
    expect(window.startUtc.toISOString()).toBe('2026-11-25T18:00:00.000Z');
    expect(window.endUtc.toISOString()).toBe('2026-11-26T17:59:59.999Z');

    const bst2355 = new Date('2026-11-26T23:55:00+06:00').getTime();
    const bst0005Next = new Date('2026-11-27T00:05:00+06:00').getTime();
    expect(bst2355).toBeGreaterThanOrEqual(window.startUtc.getTime());
    expect(bst2355).toBeLessThanOrEqual(window.endUtc.getTime());
    expect(bst0005Next).toBeGreaterThan(window.endUtc.getTime());
  });

  it('TEST-068: computes Delivery Success Rate excluding IN_TRANSIT/UNKNOWN and flags incomplete provider sync', () => {
    expect(kpiService.computeDeliverySuccessRate(9, 1)).toBe(90);
    expect(kpiService.computeCodConfirmationRate(14, 16)).toBe(87.5);
    expect(kpiService.computeRepeatCustomerRate(4, 20)).toBe(20);
    expect(
      kpiService.computeClientGrossContributionMinor({
        invoicedSaasRevenueMinor: 1_450_000,
        allocatedStaffCostMinor: 360_000,
        directExpensesMinor: 90_000,
      }),
    ).toBe(1_000_000);

    const completeness = kpiService.buildDataCompleteness(1, 4);
    expect(completeness.isComplete).toBe(false);
    expect(completeness.warnings).toHaveLength(2);
  });

  it('enforces 366-day max query window and ordered date range via ReportQuerySchema', () => {
    expect(() =>
      ReportQuerySchema.parse({ dateFrom: '2026-11-26', dateTo: '2026-11-20' }),
    ).toThrow();
    expect(() =>
      ReportQuerySchema.parse({ dateFrom: '2025-01-01', dateTo: '2026-06-01' }),
    ).toThrow();
    expect(
      CreateReportExportSchema.parse({
        reportKey: 'orders',
        format: 'XLSX',
        filters: { dateFrom: '2026-11-01', dateTo: '2026-11-26', groupBy: 'day' },
      }).format,
    ).toBe('XLSX');
  });
});
