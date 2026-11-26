import { describe, expect, it } from 'vitest';
import {
  canMutateInvoiceLineItems,
  computeInvoiceAdjustmentBalance,
  computeInvoiceTotals,
  computeOverageChargeMinor,
  computeSalaryNetPayMinor,
  isDistinctMakerChecker,
} from './finance.js';

describe('Phase 16 Finance Contracts & Pure Helpers (TEST-073, TEST-074)', () => {
  it('[TEST-073] enforces draft-only invoice mutation and computes adjustment balances accurately', () => {
    expect(canMutateInvoiceLineItems('DRAFT')).toBe(true);
    expect(canMutateInvoiceLineItems('ISSUED')).toBe(false);
    expect(canMutateInvoiceLineItems('PARTIALLY_PAID')).toBe(false);
    expect(canMutateInvoiceLineItems('PAID')).toBe(false);

    const totals = computeInvoiceTotals({
      items: [
        { quantity: 1, unitPriceMinor: 1_450_000 },
        { quantity: 10, unitPriceMinor: 2_500 },
      ],
      discountMinor: 50_000,
      taxMinor: 0,
    });
    expect(totals.subtotalMinor).toBe(1_475_000);
    expect(totals.totalMinor).toBe(1_425_000);

    const bal = computeInvoiceAdjustmentBalance({
      totalMinor: totals.totalMinor,
      amountPaidMinor: 1_000_000,
      adjustments: [
        { adjustmentType: 'CREDIT_NOTE', amountMinor: 250_000 },
        { adjustmentType: 'DEBIT_NOTE', amountMinor: 50_000 },
      ],
      currentStatus: 'PARTIALLY_PAID',
    });
    expect(bal.creditsAppliedMinor).toBe(250_000);
    expect(bal.debitsAppliedMinor).toBe(50_000);
    expect(bal.adjustedTotalMinor).toBe(1_225_000);
    expect(bal.balanceDueMinor).toBe(225_000);
    expect(bal.recommendedStatus).toBe('PARTIALLY_PAID');

    const cleared = computeInvoiceAdjustmentBalance({
      totalMinor: 1_225_000,
      amountPaidMinor: 1_000_000,
      adjustments: [{ adjustmentType: 'WAIVER', amountMinor: 225_000 }],
      currentStatus: 'PARTIALLY_PAID',
    });
    expect(cleared.balanceDueMinor).toBe(0);
    expect(cleared.recommendedStatus).toBe('PAID');
  });

  it('[TEST-074] computes payroll net pay accurately and enforces maker-checker distinctness', () => {
    expect(
      computeSalaryNetPayMinor({
        baseSalaryMinor: 4_500_000,
        bonusMinor: 500_000,
        deductionMinor: 150_000,
      }),
    ).toBe(4_850_000);

    expect(() =>
      computeSalaryNetPayMinor({
        baseSalaryMinor: 100_000,
        bonusMinor: 0,
        deductionMinor: 150_000,
      }),
    ).toThrow();

    expect(
      isDistinctMakerChecker(
        '11111111-1111-4111-8111-111111111111',
        '11111111-1111-4111-8111-111111111111',
      ),
    ).toBe(false);
    expect(
      isDistinctMakerChecker(
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ),
    ).toBe(true);

    expect(
      computeOverageChargeMinor({
        ordersUsed: 425,
        includedOrdersQuota: 400,
        overagePerOrderMinor: 2500,
      }),
    ).toEqual({ overageOrders: 25, overageAmountMinor: 62_500 });
  });
});
