import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../../../messages/en.json';
import { WORKSPACE_NAV_GROUPS } from '../../workspace/config/navigation';

vi.mock('next/navigation', () => ({
  usePathname: () => '/app/finance/invoices',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('../../../store/api-slice', () => ({
  apiSlice: { injectEndpoints: vi.fn(() => ({ endpoints: {} })) },
  useGetMeQuery: () => ({
    isLoading: false,
    data: {
      data: {
        user: { id: 'u-fin', fullName: 'Nadia Finance', email: 'finance@local.operixbd.com' },
        roles: [{ roleCode: 'FINANCE_MANAGER', tenantId: null }],
        tenants: [{ id: 't-1', name: 'Dhaka Style Hub', status: 'ACTIVE' }],
        permissions: [
          { key: 'reports.finance.read' },
          { key: 'billing.invoices.read' },
          { key: 'billing.invoices.create' },
          { key: 'billing.invoices.issue' },
          { key: 'billing.payments.read' },
          { key: 'billing.payments.reconcile' },
          { key: 'finance.expenses.read' },
          { key: 'finance.payroll.manage' },
        ],
      },
    },
  }),
}));

vi.mock('../../../store/hooks', () => ({
  useAppSelector: () => 't-1',
}));

vi.mock('../../clients/api/clients.api', () => ({
  useGetClientsQuery: () => ({ data: { data: [] } }),
}));

vi.mock('../../workforce/api/workforce.api', () => ({
  useGetEmployeesQuery: () => ({ data: { data: [] } }),
}));

vi.mock('../api/finance.api', () => ({
  useGetFinanceOverviewQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: {
        currency: 'BDT',
        scopeNote: 'Operix SaaS Subscription Billing Only',
        mrrMinor: 1_450_000,
        arrMinor: 17_400_000,
        receivablesMinor: 1_475_000,
        collectedThisMonthMinor: 1_450_000,
        invoicedThisMonthMinor: 2_925_000,
        expensesThisMonthMinor: 45_000,
        payrollThisMonthMinor: 3_750_000,
        netCollectionRatePercent: 49.6,
        pendingManualPaymentsCount: 0,
        unknownPaymentsCount: 0,
        agingBuckets: [
          { bucket: 'CURRENT', label: 'Current', invoiceCount: 1, amountMinor: 1_475_000 },
        ],
      },
    },
  }),
  useRunBillingCycleMutation: () => [vi.fn(), { isLoading: false }],
  useGetInvoicesQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [
        {
          id: 'inv-1',
          tenantId: 't-1',
          tenantName: 'Dhaka Style Hub',
          subscriptionId: 'sub-1',
          invoiceNumber: 'OPX-INV-202611-AABBCC',
          status: 'ISSUED',
          currency: 'BDT',
          subtotalMinor: 1_450_000,
          taxMinor: 0,
          discountMinor: 0,
          totalMinor: 1_450_000,
          amountPaidMinor: 0,
          creditsAppliedMinor: 0,
          debitsAppliedMinor: 0,
          adjustedTotalMinor: 1_450_000,
          balanceDueMinor: 1_450_000,
          billingPeriodStart: null,
          billingPeriodEnd: null,
          issuedAt: '2026-11-26T00:00:00Z',
          dueAt: '2026-12-03T00:00:00Z',
          pdfObjectKey: 'tenants/t-1/invoices/sample.pdf',
          pdfDownloadUrl: 'http://localhost:4000/api/v1/inbox/attachments/local-download?key=sample',
          createdBy: 'u-fin',
          createdAt: '2026-11-26T00:00:00Z',
          updatedAt: '2026-11-26T00:00:00Z',
        },
      ],
    },
  }),
  useGetInvoiceApproversQuery: () => ({ data: { data: [] } }),
  useCreateInvoiceMutation: () => [vi.fn(), { isLoading: false }],
  useIssueInvoiceMutation: () => [vi.fn(), { isLoading: false }],
  useCreateAdjustmentMutation: () => [vi.fn(), { isLoading: false }],
  useInitiateInvoicePaymentMutation: () => [vi.fn(), { isLoading: false }],
  useVerifyRedirectPaymentMutation: () => [vi.fn(), { isLoading: false }],
  useGetPaymentsQuery: () => ({ isLoading: false, error: undefined, refetch: vi.fn(), data: { data: [] } }),
  useReconcileManualPaymentMutation: () => [vi.fn(), { isLoading: false }],
}));

import { FinanceOverviewView } from './FinanceOverviewView';
import { InvoicesWorkspaceView } from './InvoicesWorkspaceView';
import { PortalBillingView } from './PortalBillingView';

describe('Phase 16 Finance & Portal Billing UI (TEST-077)', () => {
  it('registers Operix Finance and Seller Portal billing sidebar navigation cleanly', () => {
    const financeGroup = WORKSPACE_NAV_GROUPS.find((g) => g.id === 'finance');
    expect(financeGroup?.items.map((i) => i.href)).toEqual([
      '/app/finance/overview',
      '/app/finance/invoices',
      '/app/finance/payments',
      '/app/finance/expenses',
      '/app/finance/payroll',
      '/app/finance/profitability',
    ]);
    const portalGroup = WORKSPACE_NAV_GROUPS.find((g) => g.id === 'portal');
    expect(portalGroup?.items.some((i) => i.href === '/portal/invoices')).toBe(true);
    expect(portalGroup?.items.some((i) => i.href === '/portal/subscription')).toBe(true);
  });

  it('[TEST-077] renders Finance Overview MRR cards, Immutable Invoice PDF badge/download, and Seller Portal Pay Now button', () => {
    const ovHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <FinanceOverviewView />
      </NextIntlClientProvider>,
    );
    expect(ovHtml).toContain('Operix Corporate Finance');
    expect(ovHtml).toContain('Active SaaS MRR');
    expect(ovHtml).toContain('14,500');

    const invHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <InvoicesWorkspaceView />
      </NextIntlClientProvider>,
    );
    expect(invHtml).toContain('OPX-INV-202611-AABBCC');
    expect(invHtml).toContain('Immutable');
    expect(invHtml).toContain('Adjustment');
    expect(invHtml).toContain('PDF');

    const portalHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <PortalBillingView />
      </NextIntlClientProvider>,
    );
    expect(portalHtml).toContain('Pay Invoice Now');
    expect(portalHtml).toContain('Seller COD Excluded');
  });
});
