'use client';

import { useEffect, useState } from 'react';
import { CreditCard, Download, ShieldAlert } from 'lucide-react';
import type { InvoiceDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  PageHeader,
  StateBoundary,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetInvoicesQuery,
  useGetPaymentsQuery,
  useInitiateInvoicePaymentMutation,
  useVerifyRedirectPaymentMutation,
} from '../api/finance.api';

export function PortalBillingView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const tenantInfo = me?.tenants.find((t) => t.id === activeTenantId) ?? me?.tenants[0];

  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<{
    paymentId: string;
    tranId: string;
    gatewayUrl: string;
    simulated: boolean;
  } | null>(null);

  const invoicesQuery = useGetInvoicesQuery(
    { page: 1, limit: 50, activeTenantHeader: activeTenantId },
    { skip: !activeTenantId },
  );
  const paymentsQuery = useGetPaymentsQuery(
    { page: 1, limit: 20, activeTenantHeader: activeTenantId },
    { skip: !activeTenantId },
  );

  const [initiatePayment, { isLoading: initiating }] = useInitiateInvoicePaymentMutation();
  const [verifyRedirect, { isLoading: verifying }] = useVerifyRedirectPaymentMutation();

  useEffect(() => {
    if (typeof window === 'undefined' || !activeTenantId) return;
    const params = new URLSearchParams(window.location.search);
    const tranId = params.get('tran_id');
    const valId = params.get('val_id');
    const paymentIdParam = params.get('paymentId');
    if (tranId && valId && paymentIdParam) {
      void verifyRedirect({
        tenantId: activeTenantId,
        body: { paymentId: paymentIdParam, tranId, valId },
      })
        .unwrap()
        .then((res) => {
          setBannerSuccess(
            `Payment ${res.data.status}: invoice status is now ${res.data.invoiceStatus}.`,
          );
          window.history.replaceState({}, '', '/portal/invoices');
        })
        .catch((e) => {
          setBannerError(parseRtkError(e)?.message ?? 'Gateway verification failed.');
        });
    }
  }, [activeTenantId, verifyRedirect]);

  const handlePayNow = async (inv: InvoiceDto) => {
    if (!activeTenantId) return;
    setBannerError(null);
    setBannerSuccess(null);
    setPayingInvoiceId(inv.id);
    try {
      const res = await initiatePayment({
        invoiceId: inv.id,
        tenantId: activeTenantId,
        body: {
          provider: 'SSLCOMMERZ',
          returnUrl: `${window.location.origin}/portal/invoices`,
        },
      }).unwrap();
      setPendingCheckout({
        paymentId: res.data.paymentId,
        tranId: res.data.providerReference,
        gatewayUrl: res.data.gatewayUrl,
        simulated: res.data.simulated,
      });
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Could not initialize payment session.');
    } finally {
      setPayingInvoiceId(null);
    }
  };

  const handleCompleteSandboxVerify = async () => {
    if (!pendingCheckout || !activeTenantId) return;
    setBannerError(null);
    try {
      const urlObj = new URL(pendingCheckout.gatewayUrl);
      const valId = urlObj.searchParams.get('val_id') ?? `SIM-VAL-${pendingCheckout.tranId}`;
      const res = await verifyRedirect({
        tenantId: activeTenantId,
        body: {
          paymentId: pendingCheckout.paymentId,
          tranId: pendingCheckout.tranId,
          valId,
        },
      }).unwrap();
      setPendingCheckout(null);
      setBannerSuccess(
        `Server-to-server validation succeeded (${res.data.invoiceStatus}). Subscription status restored if active.`,
      );
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Payment verification rejected.');
    }
  };

  const err = parseRtkError(invoicesQuery.error);
  const rows = invoicesQuery.data?.data ?? [];
  const paymentRows = paymentsQuery.data?.data ?? [];

  const columns: DataTableColumn<InvoiceDto>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice Number',
      render: (row) => (
        <div>
          <p className="font-mono text-xs font-semibold">{row.invoiceNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            Due {formatDhakaDateTime(row.dueAt)}
          </p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Billed / Balance Due',
      className: 'text-right',
      render: (row) => (
        <div className="text-xs tabular-nums">
          <p className="font-semibold">{formatMoney(row.adjustedTotalMinor)}</p>
          <p className="text-[11px] text-muted-foreground">
            Balance: {formatMoney(row.balanceDueMinor)}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          {row.pdfDownloadUrl ? (
            <a
              href={row.pdfDownloadUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border/60 px-2 text-[11px] font-medium hover:bg-muted/50"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>PDF</span>
            </a>
          ) : null}
          {row.balanceDueMinor > 0 &&
          (row.status === 'ISSUED' || row.status === 'PARTIALLY_PAID' || row.status === 'OVERDUE') ? (
            <Button
              type="button"
              size="sm"
              disabled={initiating && payingInvoiceId === row.id}
              onClick={() => void handlePayNow(row)}
            >
              <CreditCard className="h-3 w-3" aria-hidden="true" />
              <span>
                {initiating && payingInvoiceId === row.id ? 'Starting...' : 'Pay Invoice Now'}
              </span>
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <StateBoundary
      isLoading={meQuery.isLoading || invoicesQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void invoicesQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Subscription Invoices & Payments"
          description="Download official Operix BD SaaS invoices (BDT) and pay online via SSLCommerz (bKash, Nagad, Visa/Mastercard)."
        />

        {tenantInfo?.status === 'SUSPENDED' || tenantInfo?.status === 'GRACE' ? (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Your workspace status is currently <strong>{tenantInfo.status}</strong>. Paying any overdue invoice below immediately runs server-to-server validation and restores workspace access.
            </span>
          </div>
        ) : null}

        {pendingCheckout ? (
          <Card className="border-primary/40 bg-primary/5 shadow-none">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <div>
                <p className="font-semibold">
                  SSLCommerz Gateway Session Ready ({pendingCheckout.tranId})
                </p>
                <p className="text-muted-foreground">
                  {pendingCheckout.simulated
                    ? 'Sandbox credentials not set — run server-to-server validation directly in test mode, or open the gateway URL.'
                    : 'Complete payment in the SSLCommerz checkout window.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!pendingCheckout.simulated ? (
                  <a
                    href={pendingCheckout.gatewayUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center rounded-lg bg-primary px-3 font-medium text-primary-foreground"
                  >
                    Open SSLCommerz Checkout →
                  </a>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={verifying}
                    onClick={() => void handleCompleteSandboxVerify()}
                  >
                    {verifying ? 'Validating S2S...' : 'Validate Sandbox Payment'}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {bannerSuccess ? (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {bannerSuccess}
          </div>
        ) : null}
        {bannerError ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {bannerError}
          </div>
        ) : null}

        <Card className="border-border/60 shadow-none">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm font-semibold">
              <span>Operix SaaS Invoices ({rows.length})</span>
              <Badge tone="neutral">Seller COD Excluded</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No invoices issued yet"
              emptyDescription="Your monthly Operix BD service invoices will appear here once issued."
            />
          </CardContent>
        </Card>

        {paymentRows.length > 0 ? (
          <Card className="border-border/60 shadow-none">
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                Recent Payment Receipts ({paymentRows.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {paymentRows.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between rounded-lg border border-border/60 px-3 py-2"
                >
                  <div>
                    <span className="font-mono font-medium">{p.providerReference}</span>
                    <span className="ml-2 text-muted-foreground">({p.provider})</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold tabular-nums">{formatMoney(p.amountMinor)}</span>
                    <StatusBadge status={p.status} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </StateBoundary>
  );
}
