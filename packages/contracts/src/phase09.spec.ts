import { describe, expect, it } from 'vitest';
import {
  buildCsvErrorReport,
  calculateOrderPricing,
  getAllowedOrderTransitions,
  isValidOrderTransition,
  parseBdtStringToMinor,
  parseCsvMatrix,
} from './index.js';

describe('Phase 09 Contracts — Pricing, State Machine & CSV Utilities', () => {
  it('converts decimal BDT strings to integer poysha without float rounding bugs (TEST-043)', () => {
    expect(parseBdtStringToMinor('149.99')).toBe(14999);
    expect(parseBdtStringToMinor('1250')).toBe(125000);
    expect(parseBdtStringToMinor('1,250.5')).toBe(125050);
    expect(() => parseBdtStringToMinor('-5')).toThrow();
    expect(() => parseBdtStringToMinor('abc')).toThrow();
  });

  it('calculates server-authoritative order totals and rejects invalid discount (TEST-019)', () => {
    const res = calculateOrderPricing({
      items: [
        { productVariantId: '00000000-0000-0000-0000-000000000001', unitPriceMinor: 120000, quantity: 2 },
        { productVariantId: '00000000-0000-0000-0000-000000000002', unitPriceMinor: 5000, quantity: 1 },
      ],
      discountMinor: 5000,
      deliveryFeeMinor: 7000,
      paymentMethod: 'COD',
    });
    expect(res.subtotalMinor).toBe(245000);
    expect(res.totalMinor).toBe(247000);
    expect(res.codCollectibleMinor).toBe(247000);

    const prepaid = calculateOrderPricing({
      items: [{ productVariantId: '00000000-0000-0000-0000-000000000001', unitPriceMinor: 100000, quantity: 1 }],
      discountMinor: 0,
      deliveryFeeMinor: 7000,
      paymentMethod: 'PREPAID_MFS',
    });
    expect(prepaid.codCollectibleMinor).toBe(0);

    expect(() =>
      calculateOrderPricing({
        items: [{ productVariantId: '00000000-0000-0000-0000-000000000001', unitPriceMinor: 10000, quantity: 1 }],
        discountMinor: 15000,
        deliveryFeeMinor: 0,
        paymentMethod: 'COD',
      }),
    ).toThrow(/exceed subtotalMinor/);
  });

  it('enforces valid and invalid order state transitions across 12 states (TEST-020)', () => {
    expect(isValidOrderTransition('DRAFT', 'PENDING_VERIFICATION')).toBe(true);
    expect(isValidOrderTransition('PENDING_VERIFICATION', 'CONFIRMED')).toBe(true);
    expect(isValidOrderTransition('CONFIRMED', 'READY_TO_SHIP')).toBe(true);
    expect(isValidOrderTransition('DELIVERED', 'DRAFT')).toBe(false);
    expect(isValidOrderTransition('CANCELLED', 'CONFIRMED')).toBe(false);
    expect(isValidOrderTransition('RETURNED', 'DELIVERED')).toBe(false);
    expect(getAllowedOrderTransitions('RETURNED')).toHaveLength(0);
    expect(getAllowedOrderTransitions('CANCELLED')).toHaveLength(0);
  });

  it('strips UTF-8 BOM, handles quoted commas, and builds CSV error report (TEST-044)', () => {
    const csv = '\uFEFFproduct_name,sku,selling_price_bdt\r\n"Dhakai Jamdani, Maroon",JMD-01,2450.50\r\n';
    const parsed = parseCsvMatrix(csv);
    expect(parsed.headers).toEqual(['product_name', 'sku', 'selling_price_bdt']);
    expect(parsed.rows).toEqual([['Dhakai Jamdani, Maroon', 'JMD-01', '2450.50']]);

    const errCsv = buildCsvErrorReport([
      { rowNumber: 3, identifier: 'JMD-01', field: 'sku', message: 'Duplicate SKU' },
    ]);
    expect(errCsv).toContain('row_number,identifier,field,error_message');
    expect(errCsv).toContain('3,JMD-01,sku,Duplicate SKU');
  });
});
