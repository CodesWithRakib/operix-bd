import { describe, expect, it } from 'vitest';
import {
  computeInvoiceTotals,
  computeOverageChargeMinor,
  computeSubscriptionCycleMultiplier,
} from '@operix/contracts';
import { BillingSchedulerProcessor } from './billing-scheduler.processor.js';

describe('Phase 16 Worker BillingSchedulerProcessor (TEST-078)', () => {
  it('calculates cycle renewal & overage charges cleanly and safely skips when DB is unconfigured', async () => {
    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;

    try {
      const processor = new BillingSchedulerProcessor();
      const cycleMultiplier = computeSubscriptionCycleMultiplier('QUARTERLY');
      expect(cycleMultiplier).toBe(3);

      const overage = computeOverageChargeMinor({
        ordersUsed: 430,
        includedOrdersQuota: 400,
        overagePerOrderMinor: 2500,
      });
      expect(overage).toEqual({ overageOrders: 30, overageAmountMinor: 75_000 });

      const totals = computeInvoiceTotals({
        items: [
          { quantity: cycleMultiplier, unitPriceMinor: 1_450_000 },
          { quantity: overage.overageOrders, unitPriceMinor: 2500 },
        ],
        discountMinor: 0,
        taxMinor: 0,
      });
      expect(totals.totalMinor).toBe(4_425_000);

      const res = await processor.runDailyBillingSweep(new Date());
      expect(res).toEqual({ generatedInvoices: 0, graceMoved: 0, suspendedCount: 0 });
      await processor.onModuleDestroy();
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });
});
