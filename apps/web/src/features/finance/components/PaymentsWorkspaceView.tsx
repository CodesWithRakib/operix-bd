'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText } from 'lucide-react';
import type { PaymentDto, PaymentStatus, PermissionKey } from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  FormField,
  Input,
  PageHeader,
  PermissionGate,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useGetInvoicesQuery,
  useGetPaymentsQuery,
  useReconcileManualPaymentMutation,
} from '../api/finance.api';

export function PaymentsWorkspaceView() {
  const meQuery = useGetMeQuery();
  const perms = new Set<PermissionKey>((meQuery.data?.data.permissions ?? []).map((p) => p.key));
  const canReconcile = perms.has('billing.payments.reconcile');

  const [statusFilter, setStatusFilter] = useState('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [invoiceId, setInvoiceId] = useState('');
  const [provider, setProvider] = useState<'MANUAL_MFS' | 'MANUAL_BANK'>('MANUAL_MFS');
  const [providerReference, setProviderReference] = useState('');
  const [amountBdt, setAmountBdt] = useState('');
  const [notes, setNotes] = useState('');

  const paymentsQuery = useGetPaymentsQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as PaymentStatus | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const openInvoicesQuery = useGetInvoicesQuery(
    { page: 1, limit: 50 },
    { skip: !reconcileOpen },
  );
  const [reconcileManual, { isLoading: reconciling }] = useReconcileManualPaymentMutation();

  const err = parseRtkError(paymentsQuery.error);
  const rows = paymentsQuery.data?.data ?? [];
  const pagination = paymentsQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : rows.length;
  const openInvoices = (openInvoicesQuery.data?.data ?? []).filter(
    (inv) => inv.status !== 'DRAFT' && inv.status !== 'PAID' && inv.status !== 'VOIDED',
  );
  const unknownCount = rows.filter((r) => r.status === 'UNKNOWN').length;

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setBannerSuccess(null);
    const chosenId = invoiceId || (openInvoices[0]?.id ?? '');
    const amountMinor = Math.round(Number(amountBdt) * 100);
    if (!chosenId || !Number.isFinite(amountMinor) || amountMinor <= 0) {
      setBannerError('Select an open invoice and enter a valid BDT amount.');
      return;
    }
    try {
      await reconcileManual({
        invoiceId: chosenId,
        provider,
        providerReference: providerReference.trim(),
        amountMinor,
        paidAt: new Date().toISOString(),
        notes: notes.trim() || null,
      }).unwrap();
      setReconcileOpen(false);
      setProviderReference('');
      setAmountBdt('');
      setNotes('');
      setBannerSuccess('Manual payment reconciled and applied to invoice.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed reconciling payment.');
    }
  };

  const columns: DataTableColumn<PaymentDto>[] = [
    {
      key: 'invoiceNumber',
      header: 'Reference & Provider',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => (
        <div>
          <p className="font-mono text-xs font-semibold">{row.providerReference}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.provider} · {row.invoiceNumber ?? row.invoiceId.slice(0, 8)} ·{' '}
            {row.tenantName ?? row.tenantId.slice(0, 8)}
          </p>
        </div>
      ),
    },
    {
      key: 'amountMinor',
      header: 'Amount',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs font-semibold tabular-nums">{formatMoney(row.amountMinor)}</span>
      ),
    },
    {
      key: 'paidAt',
      header: 'Timestamp',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {formatDhakaDateTime(row.paidAt ?? row.createdAt)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Validation',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'proof',
      header: 'Proof',
      className: 'text-right',
      render: (row) =>
        row.proofDownloadUrl ? (
          <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[11px]">
            <a href={row.proofDownloadUrl} target="_blank" rel="noreferrer">
              <FileText className="h-3 w-3" aria-hidden="true" />
              <span>Receipt</span>
            </a>
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <StateBoundary
      isLoading={paymentsQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void paymentsQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Subscription Payments & MFS Reconciliation"
          description="Server-validated SSLCommerz/gateway transactions and manual bKash/Nagad/Bank proof reconciliation."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search payments"
                className="h-8 w-48 text-xs"
                placeholder="Search ref, invoice # or client..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <SelectField
                size="sm"
                aria-label="Filter payment status"
                className="w-40"
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Statuses' },
                  { value: 'VALIDATED', label: 'VALIDATED' },
                  { value: 'PENDING', label: 'PENDING' },
                  { value: 'UNKNOWN', label: 'UNKNOWN' },
                  { value: 'FAILED', label: 'FAILED' },
                ]}
              />
              <PermissionGate allowed={canReconcile}>
                <Button type="button" size="sm" onClick={() => setReconcileOpen(true)}>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reconcile Manual Proof</span>
                </Button>
              </PermissionGate>
            </div>
          }
        />

        {unknownCount > 0 ? (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {unknownCount} payment(s) returned gateway validation timeouts (`UNKNOWN`) and are queued for background reconciliation; invoices are never prematurely marked PAID.
            </span>
          </div>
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
            <CardTitle className="text-sm font-semibold">Transactions ({totalCount})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No payment transactions yet"
              emptyDescription="Gateway checkouts and manual reconciliations appear here."
              sorting={sorting}
              pagination={
                pagination && pagination.type === 'offset'
                  ? {
                      page: pagination.page,
                      totalPages: pagination.totalPages,
                      total: pagination.total,
                      onPageChange: setPage,
                    }
                  : null
              }
            />
          </CardContent>
        </Card>

        <Sheet open={reconcileOpen} onOpenChange={setReconcileOpen}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Reconcile Manual Bank / MFS Payment</SheetTitle>
              <SheetDescription>
                Applies validated manual transfer funds to an issued invoice and automatically restores suspended service if paid in full.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleReconcile(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Open Invoice" htmlFor="rec-invoice">
                  <SelectField
                    id="rec-invoice"
                    value={invoiceId}
                    onValueChange={(id) => {
                      setInvoiceId(id);
                      const inv = openInvoices.find((i) => i.id === id);
                      if (inv) setAmountBdt((inv.balanceDueMinor / 100).toFixed(2));
                    }}
                    options={[
                      { value: '', label: 'Select open invoice...' },
                      ...openInvoices.map((inv) => ({
                        value: inv.id,
                        label: `${inv.invoiceNumber} — ${inv.tenantName} (Due ${formatMoney(inv.balanceDueMinor)})`,
                      })),
                    ]}
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="Channel" htmlFor="rec-channel">
                    <SelectField
                      id="rec-channel"
                      value={provider}
                      onValueChange={(v) => setProvider(v as 'MANUAL_MFS' | 'MANUAL_BANK')}
                      options={[
                        { value: 'MANUAL_MFS', label: 'MANUAL MFS (bKash / Nagad)' },
                        { value: 'MANUAL_BANK', label: 'MANUAL BANK (BEFTN / NPSB)' },
                      ]}
                    />
                  </FormField>
                  <FormField label="Amount Paid (BDT)" htmlFor="rec-amount">
                    <Input
                      id="rec-amount"
                      type="number"
                      step="0.01"
                      min="1"
                      value={amountBdt}
                      onChange={(e) => setAmountBdt(e.target.value)}
                      required
                    />
                  </FormField>
                </div>
                <FormField label="Bank Reference / MFS TxID" htmlFor="rec-ref">
                  <Input
                    id="rec-ref"
                    value={providerReference}
                    onChange={(e) => setProviderReference(e.target.value)}
                    placeholder="BKASH-TXN-8J92KL"
                    required
                  />
                </FormField>
                <FormField label="Verification Notes" htmlFor="rec-notes">
                  <Input
                    id="rec-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Verified against Operix BRAC Bank statement"
                  />
                </FormField>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setReconcileOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={reconciling}>
                  {reconciling ? 'Reconciling...' : 'Confirm & Credit Invoice'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>
      </div>
    </StateBoundary>
  );
}
