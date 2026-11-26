import { describe, expect, it } from 'vitest';
import {
  canMutateInvoiceLineItems,
  computeInvoiceAdjustmentBalance,
  computeInvoiceTotals,
  computeSalaryNetPayMinor,
  isDistinctMakerChecker,
} from '@operix/contracts';
import { SslcommerzAdapter } from '../../integrations/payments/sslcommerz.adapter.js';
import { InvoicePdfGenerator } from './invoice-pdf.generator.js';

describe('Phase 16 Finance Unit Tests (TEST-073, TEST-074)', () => {
  it('[TEST-073] blocks mutation once invoice is ISSUED and verifies adjustment math & PDF output', async () => {
    expect(canMutateInvoiceLineItems('DRAFT')).toBe(true);
    expect(canMutateInvoiceLineItems('ISSUED')).toBe(false);
    expect(canMutateInvoiceLineItems('OVERDUE')).toBe(false);

    const totals = computeInvoiceTotals({
      items: [{ quantity: 1, unitPriceMinor: 1_450_000 }],
      discountMinor: 50_000,
      taxMinor: 0,
    });
    expect(totals.totalMinor).toBe(1_400_000);

    const bal = computeInvoiceAdjustmentBalance({
      totalMinor: totals.totalMinor,
      amountPaidMinor: 1_000_000,
      adjustments: [{ adjustmentType: 'CREDIT_NOTE', amountMinor: 400_000 }],
      currentStatus: 'PARTIALLY_PAID',
    });
    expect(bal.balanceDueMinor).toBe(0);
    expect(bal.recommendedStatus).toBe('PAID');

    const pdfGen = new InvoicePdfGenerator();
    const pdfBuf = await pdfGen.generate({
      invoiceNumber: 'OPX-INV-202611-TEST01',
      tenantName: 'Dhaka Style Hub',
      status: 'ISSUED',
      currency: 'BDT',
      issuedAt: new Date('2026-11-26T00:00:00Z'),
      dueAt: new Date('2026-12-01T00:00:00Z'),
      billingPeriodStart: new Date('2026-11-01T00:00:00Z'),
      billingPeriodEnd: new Date('2026-12-01T00:00:00Z'),
      subtotalMinor: 1_450_000,
      discountMinor: 50_000,
      taxMinor: 0,
      totalMinor: 1_400_000,
      amountPaidMinor: 1_000_000,
      items: [
        {
          description: 'Growth Operations Monthly',
          quantity: 1,
          unitPriceMinor: 1_450_000,
          lineTotalMinor: 1_450_000,
        },
      ],
    });
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('[TEST-074] validates SSLCommerz server-to-server validation outcomes, timeouts, and amount mismatches', async () => {
    expect(
      computeSalaryNetPayMinor({
        baseSalaryMinor: 3_500_000,
        bonusMinor: 250_000,
        deductionMinor: 50_000,
      }),
    ).toBe(3_700_000);
    expect(isDistinctMakerChecker('u-1', 'u-1')).toBe(false);
    expect(isDistinctMakerChecker('u-1', 'u-2')).toBe(true);

    const adapter = new SslcommerzAdapter();
    adapter.configureOverrides({
      baseUrl: 'https://mock-sslcommerz.local',
      storeId: 'store1',
      storePasswd: 'pass1',
      nodeEnv: 'test',
      httpFetch: async (url) => {
        if (url.includes('/validator/')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                status: 'VALID',
                tran_id: 'OPX-TRAN-1',
                val_id: 'VAL-1',
                currency_type: 'BDT',
                currency_amount: '14500.00',
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              status: 'SUCCESS',
              GatewayPageURL: 'https://mock-sslcommerz.local/pay/abc',
              sessionkey: 'sess-1',
            }),
        };
      },
    });

    const session = await adapter.initSession({
      invoiceId: 'inv-1',
      invoiceNumber: 'OPX-INV-1',
      tenantId: 'ten-1',
      tenantName: 'Dhaka Style Hub',
      amountMinor: 1_450_000,
      currency: 'BDT',
      tranId: 'OPX-TRAN-1',
      successUrl: 'http://localhost:5000/portal/invoices',
      failUrl: 'http://localhost:5000/portal/invoices',
      cancelUrl: 'http://localhost:5000/portal/invoices',
      ipnUrl: 'http://localhost:4000/api/v1/payments/webhooks/sslcommerz',
      customerName: 'Kamrul',
      customerEmail: 'client@local.operixbd.com',
      customerPhone: '+8801700000000',
    });
    expect(session.gatewayUrl).toBe('https://mock-sslcommerz.local/pay/abc');

    const okRes = await adapter.validateTransaction({
      valId: 'VAL-1',
      tranId: 'OPX-TRAN-1',
      expectedAmountMinor: 1_450_000,
      expectedCurrency: 'BDT',
    });
    expect(okRes.outcome).toBe('VALIDATED');
    expect(okRes.paidAmountMinor).toBe(1_450_000);

    // Forged mismatch test
    const mismatchRes = await adapter.validateTransaction({
      valId: 'VAL-1',
      tranId: 'OPX-TRAN-1',
      expectedAmountMinor: 2_800_000,
      expectedCurrency: 'BDT',
    });
    expect(mismatchRes.outcome).toBe('MISMATCH');
    expect(mismatchRes.paymentStatus).toBe('FAILED');

    // Network timeout -> UNKNOWN for background payment.reconcile retry
    adapter.configureOverrides({
      baseUrl: 'https://mock-sslcommerz.local',
      storeId: 'store1',
      storePasswd: 'pass1',
      nodeEnv: 'test',
      httpFetch: async () => {
        throw new Error('ETIMEDOUT');
      },
    });
    const timeoutRes = await adapter.validateTransaction({
      valId: 'VAL-2',
      tranId: 'OPX-TRAN-1',
      expectedAmountMinor: 1_450_000,
      expectedCurrency: 'BDT',
    });
    expect(timeoutRes.outcome).toBe('UNKNOWN');
    expect(timeoutRes.paymentStatus).toBe('UNKNOWN');
  });
});
