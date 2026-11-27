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
  Input,
  PageHeader,
  PaginationBar,
  StateBoundary,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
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

  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });
  const [paymentsPage, setPaymentsPage] = useState(1);

  const invoicesQuery = useGetInvoicesQuery(
    {
      page,
      limit: 20,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
      activeTenantHeader: activeTenantId,
    },
    { skip: !activeTenantId },
  );
  const paymentsQuery = useGetPaymentsQuery(
    { page: paymentsPage, limit: 20, activeTenantHeader: activeTenantId },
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
  const invoicesPagination = invoicesQuery.data?.meta?.pagination;
  const totalInvoices =
    invoicesPagination && 'total' in invoicesPagination ? invoicesPagination.total : rows.length;
  const paymentRows = paymentsQuery.data?.data ?? [];
  const paymentsPagination = paymentsQuery.data?.meta?.pagination;
  const totalPayments =
    paymentsPagination && 'total' in paymentsPagination
      ? paymentsPagination.total
      : paymentRows.length;

  const columns: DataTableColumn<InvoiceDto>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice Number',
      sortable: true,
      defaultSortOrder: 'asc',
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
      key: 'totalMinor',
      header: 'Billed / Balance Due',
      sortable: true,
      defaultSortOrder: 'desc',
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
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          {row.pdfDownloadUrl ? (
            <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[11px]">
              <a href={row.pdfDownloadUrl} target="_blank" rel="noreferrer">
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>PDF</span>
              </a>
            </Button>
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
          actions={
            <Input
              aria-label="Search portal invoices"
              className="h-8 w-52 text-xs"
              placeholder="Search invoice #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          }
        />

        {tenantInfo?.status === 'SUSPENDED' || tenantInfo?.status === 'GRACE' ? (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Your workspace status is currently <strong>{tenantInfo.status}</strong>. Paying any overdue invoice below immediately runs server-to-server validation and restores workspace access.
            </span>
          </div>
        ) : null}

        {pendingCheckout ? (
          <Card className="border-primary/25 bg-primary/5">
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
                  <Button asChild size="sm">
                    <a href={pendingCheckout.gatewayUrl} target="_blank" rel="noreferrer">
                      Open SSLCommerz Checkout →
                    </a>
                  </Button>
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
          <div className="rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
            {bannerSuccess}
          </div>
        ) : null}
        {bannerError ? (
          <div className="rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            {bannerError}
          </div>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm font-semibold">
              <span>Operix SaaS Invoices ({totalInvoices})</span>
              <Badge tone="neutral">Seller COD Excluded</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No invoices issued yet"
              emptyDescription="Your monthly Operix BD service invoices will appear here once issued."
              sorting={sorting}
              pagination={
                invoicesPagination && invoicesPagination.type === 'offset'
                  ? {
                      page: invoicesPagination.page,
                      totalPages: invoicesPagination.totalPages,
                      total: invoicesPagination.total,
                      onPageChange: setPage,
                    }
                  : null
              }
            />
          </CardContent>
        </Card>

        {paymentRows.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                Recent Payment Receipts ({totalPayments})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 text-xs">
              <div className="space-y-2 p-6">
                {paymentRows.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between rounded-xl bg-muted/45 px-3.5 py-2.5"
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
              </div>
              {paymentsPagination && paymentsPagination.type === 'offset' ? (
                <PaginationBar
                  page={paymentsPagination.page}
                  totalPages={paymentsPagination.totalPages}
                  total={paymentsPagination.total}
                  onPageChange={setPaymentsPage}
                />
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </StateBoundary>
  );
}
