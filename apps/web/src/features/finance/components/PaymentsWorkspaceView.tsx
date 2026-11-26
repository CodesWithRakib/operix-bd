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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  PageHeader,
  PermissionGate,
  StateBoundary,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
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
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [invoiceId, setInvoiceId] = useState('');
  const [provider, setProvider] = useState<'MANUAL_MFS' | 'MANUAL_BANK'>('MANUAL_MFS');
  const [providerReference, setProviderReference] = useState('');
  const [amountBdt, setAmountBdt] = useState('');
  const [notes, setNotes] = useState('');

  const paymentsQuery = useGetPaymentsQuery({
    page: 1,
    limit: 30,
    status: (statusFilter || undefined) as PaymentStatus | undefined,
  });
  const openInvoicesQuery = useGetInvoicesQuery(
    { page: 1, limit: 50 },
    { skip: !reconcileOpen },
  );
  const [reconcileManual, { isLoading: reconciling }] = useReconcileManualPaymentMutation();

  const err = parseRtkError(paymentsQuery.error);
  const rows = paymentsQuery.data?.data ?? [];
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
      key: 'ref',
      header: 'Reference & Provider',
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
      key: 'amount',
      header: 'Amount',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs font-semibold tabular-nums">{formatMoney(row.amountMinor)}</span>
      ),
    },
    {
      key: 'paidAt',
      header: 'Timestamp',
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {formatDhakaDateTime(row.paidAt ?? row.createdAt)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Validation',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'proof',
      header: 'Proof',
      className: 'text-right',
      render: (row) =>
        row.proofDownloadUrl ? (
          <a
            href={row.proofDownloadUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/60 px-2 text-[11px] font-medium hover:bg-muted/50"
          >
            <FileText className="h-3 w-3" aria-hidden="true" />
            <span>Receipt</span>
          </a>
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
            <div className="flex flex-wrap gap-2">
              <NativeSelect
                aria-label="Filter payment status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="VALIDATED">VALIDATED</option>
                <option value="PENDING">PENDING</option>
                <option value="UNKNOWN">UNKNOWN</option>
                <option value="FAILED">FAILED</option>
              </NativeSelect>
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
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {unknownCount} payment(s) returned gateway validation timeouts (`UNKNOWN`) and are queued for background reconciliation; invoices are never prematurely marked PAID.
            </span>
          </div>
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
            <CardTitle className="text-sm font-semibold">Transactions ({rows.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No payment transactions yet"
              emptyDescription="Gateway checkouts and manual reconciliations appear here."
            />
          </CardContent>
        </Card>

        <Dialog open={reconcileOpen} onOpenChange={setReconcileOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reconcile Manual Bank / MFS Payment</DialogTitle>
              <DialogDescription>
                Applies validated manual transfer funds to an issued invoice and automatically restores suspended service if paid in full.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(e) => void handleReconcile(e)} className="space-y-3">
              <FormField label="Open Invoice">
                <NativeSelect
                  value={invoiceId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setInvoiceId(id);
                    const inv = openInvoices.find((i) => i.id === id);
                    if (inv) setAmountBdt((inv.balanceDueMinor / 100).toFixed(2));
                  }}
                >
                  <option value="">Select open invoice...</option>
                  {openInvoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.invoiceNumber} — {inv.tenantName} (Due {formatMoney(inv.balanceDueMinor)})
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Channel">
                  <NativeSelect
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as 'MANUAL_MFS' | 'MANUAL_BANK')}
                  >
                    <option value="MANUAL_MFS">MANUAL MFS (bKash / Nagad)</option>
                    <option value="MANUAL_BANK">MANUAL BANK (BEFTN / NPSB)</option>
                  </NativeSelect>
                </FormField>
                <FormField label="Amount Paid (BDT)">
                  <Input
                    type="number"
                    step="0.01"
                    min="1"
                    value={amountBdt}
                    onChange={(e) => setAmountBdt(e.target.value)}
                    required
                  />
                </FormField>
              </div>
              <FormField label="Bank Reference / MFS TxID">
                <Input
                  value={providerReference}
                  onChange={(e) => setProviderReference(e.target.value)}
                  placeholder="BKASH-TXN-8J92KL"
                  required
                />
              </FormField>
              <FormField label="Verification Notes">
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Verified against Operix BRAC Bank statement"
                />
              </FormField>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setReconcileOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={reconciling}>
                  {reconciling ? 'Reconciling...' : 'Confirm & Credit Invoice'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </StateBoundary>
  );
}
