'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Banknote, Play, Receipt, TrendingUp, Wallet } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  PermissionGate,
  StatCard,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatMoney } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useGetFinanceOverviewQuery,
  useRunBillingCycleMutation,
} from '../api/finance.api';

export function FinanceOverviewView() {
  const meQuery = useGetMeQuery();
  const perms = new Set((meQuery.data?.data.permissions ?? []).map((p) => p.key));
  const canRunBilling = perms.has('billing.invoices.issue');

  const overviewQuery = useGetFinanceOverviewQuery();
  const [runCycle, { isLoading: runningCycle }] = useRunBillingCycleMutation();
  const [cycleMessage, setCycleMessage] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const overview = overviewQuery.data?.data;
  const err = parseRtkError(overviewQuery.error);

  const handleRunCycle = async () => {
    setBannerError(null);
    setCycleMessage(null);
    try {
      const res = await runCycle().unwrap();
      const d = res.data;
      setCycleMessage(
        `Billing cycle completed: ${d.generatedInvoices} renewal invoice(s) issued, ${d.movedToGraceSubscriptions} moved to GRACE, ${d.suspendedSubscriptions} suspended.`,
      );
    } catch (e) {
      setBannerError(parseRtkError(e)?.message ?? 'Failed executing billing renewal sweep.');
    }
  };

  return (
    <StateBoundary
      isLoading={overviewQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void overviewQuery.refetch()}
      isEmpty={!overview}
    >
      {overview ? (
        <div className="space-y-4">
          <PageHeader
            title="Operix Corporate Finance & MRR Overview"
            description="Recurring BDT subscription revenue, collections, receivables aging, and expense/payroll cash flow."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <PermissionGate allowed={canRunBilling}>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleRunCycle()}
                    disabled={runningCycle}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{runningCycle ? 'Running...' : 'Run Billing Cycle'}</span>
                  </Button>
                </PermissionGate>
                <Link
                  href="/app/finance/invoices"
                  className="inline-flex h-8 items-center rounded-lg border border-border/60 px-3 text-xs font-medium hover:bg-muted/50"
                >
                  Open Invoices →
                </Link>
              </div>
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-4 py-2 text-xs">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Badge tone="info">Operix SaaS Billing (BDT)</Badge>
              <span>{overview.scopeNote}</span>
            </div>
            <div className="flex items-center gap-2">
              {overview.unknownPaymentsCount > 0 ? (
                <Badge tone="warning">
                  {overview.unknownPaymentsCount} UNKNOWN payment(s) awaiting reconcile
                </Badge>
              ) : null}
              <Badge tone="neutral">
                Collection Rate: {overview.netCollectionRatePercent}%
              </Badge>
            </div>
          </div>

          {cycleMessage ? (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {cycleMessage}
            </div>
          ) : null}
          {bannerError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {bannerError}
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Active SaaS MRR"
              value={formatMoney(overview.mrrMinor)}
              hint={`ARR run rate: ${formatMoney(overview.arrMinor)}`}
              icon={<TrendingUp className="h-4 w-4 text-emerald-600" aria-hidden="true" />}
            />
            <StatCard
              label="Open SaaS Receivables"
              value={formatMoney(overview.receivablesMinor)}
              hint={`${overview.pendingManualPaymentsCount} pending gateway checkout(s)`}
              icon={<Receipt className="h-4 w-4 text-amber-600" aria-hidden="true" />}
            />
            <StatCard
              label="Collected This Month"
              value={formatMoney(overview.collectedThisMonthMinor)}
              hint={`Billed this month: ${formatMoney(overview.invoicedThisMonthMinor)}`}
              icon={<Wallet className="h-4 w-4 text-sky-600" aria-hidden="true" />}
            />
            <StatCard
              label="Operating Expenses & Payroll"
              value={formatMoney(overview.expensesThisMonthMinor + overview.payrollThisMonthMinor)}
              hint={`Expenses ${formatMoney(overview.expensesThisMonthMinor)} · Payroll ${formatMoney(overview.payrollThisMonthMinor)}`}
              icon={<Banknote className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
            />
          </div>

          <Card className="border-border/60 shadow-none">
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                SaaS Receivables Aging Breakdown
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {overview.agingBuckets.map((bucket) => (
                <div
                  key={bucket.bucket}
                  className="rounded-lg border border-border/60 bg-background p-3"
                >
                  <p className="text-[11px] font-medium text-muted-foreground">{bucket.label}</p>
                  <p className="mt-1 text-base font-semibold tabular-nums">
                    {formatMoney(bucket.amountMinor)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {bucket.invoiceCount} open invoice(s)
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-3">
            <Card className="border-border/60 shadow-none">
              <CardHeader>
                <CardTitle className="text-sm">Invoices & Adjustments</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Issue immutable BDT invoices, download PDFs, and process maker-checker Credit/Debit Notes.
                <div className="mt-2">
                  <Link href="/app/finance/invoices" className="font-medium text-primary hover:underline">
                    Manage Invoices →
                  </Link>
                </div>
              </CardContent>
            </Card>
            <Card className="border-border/60 shadow-none">
              <CardHeader>
                <CardTitle className="text-sm">Payments & MFS Reconciliation</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Inspect SSLCommerz server-to-server validations and reconcile manual bKash/Nagad/Bank proofs.
                <div className="mt-2">
                  <Link href="/app/finance/payments" className="font-medium text-primary hover:underline">
                    Reconcile Payments →
                  </Link>
                </div>
              </CardContent>
            </Card>
            <Card className="border-border/60 shadow-none">
              <CardHeader>
                <CardTitle className="text-sm">Client Profitability P&L</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Compare SaaS revenue vs allocated staff payroll cost & direct client expenses.
                <div className="mt-2">
                  <Link href="/app/finance/profitability" className="font-medium text-primary hover:underline">
                    View Client Contribution →
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </StateBoundary>
  );
}
