'use client';

import { useState } from 'react';
import { Download, FileCheck2, Lock, Plus, Scale } from 'lucide-react';
import type { FinancialAdjustmentType, InvoiceDto, InvoiceStatus, PermissionKey } from '@operix/contracts';
import {
  Badge,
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
import { useGetClientsQuery } from '../../clients/api/clients.api';
import {
  useCreateAdjustmentMutation,
  useCreateInvoiceMutation,
  useGetInvoiceApproversQuery,
  useGetInvoicesQuery,
  useIssueInvoiceMutation,
} from '../api/finance.api';

export function InvoicesWorkspaceView() {
  const meQuery = useGetMeQuery();
  const perms = new Set<PermissionKey>((meQuery.data?.data.permissions ?? []).map((p) => p.key));
  const canCreate = perms.has('billing.invoices.create');
  const canIssue = perms.has('billing.invoices.issue');

  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [adjInvoice, setAdjInvoice] = useState<InvoiceDto | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [tenantId, setTenantId] = useState('');
  const [description, setDescription] = useState('Growth Operations Monthly SaaS Subscription');
  const [quantity, setQuantity] = useState('1');
  const [unitPriceBdt, setUnitPriceBdt] = useState('14500');
  const [discountBdt, setDiscountBdt] = useState('0');
  const [dueDate, setDueDate] = useState(
    () => new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10),
  );

  const [adjType, setAdjType] = useState<FinancialAdjustmentType>('CREDIT_NOTE');
  const [adjAmountBdt, setAdjAmountBdt] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [approverId, setApproverId] = useState('');

  const invoicesQuery = useGetInvoicesQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as InvoiceStatus | undefined,
  });
  const clientsQuery = useGetClientsQuery({ page: 1, limit: 100 }, { skip: !createOpen });
  const approversQuery = useGetInvoiceApproversQuery(undefined, { skip: !adjInvoice });

  const [createInvoice, { isLoading: creating }] = useCreateInvoiceMutation();
  const [issueInvoice, { isLoading: issuing }] = useIssueInvoiceMutation();
  const [createAdjustment, { isLoading: adjusting }] = useCreateAdjustmentMutation();

  const err = parseRtkError(invoicesQuery.error);
  const rows = invoicesQuery.data?.data ?? [];
  const clients = clientsQuery.data?.data ?? [];
  const approvers = approversQuery.data?.data ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setBannerSuccess(null);
    const unitPriceMinor = Math.round(Number(unitPriceBdt) * 100);
    const discountMinor = Math.round(Number(discountBdt || '0') * 100);
    const qty = Math.max(1, Math.trunc(Number(quantity || '1')));
    const targetTenantId = tenantId || (clients[0]?.id ?? '');
    if (!targetTenantId) {
      setBannerError('Select a target client workspace.');
      return;
    }
    try {
      await createInvoice({
        tenantId: targetTenantId,
        items: [{ description: description.trim(), quantity: qty, unitPriceMinor }],
        discountMinor,
        taxMinor: 0,
        dueAt: new Date(`${dueDate}T23:59:59+06:00`).toISOString(),
        issueImmediately: false,
      }).unwrap();
      setCreateOpen(false);
      setBannerSuccess('Draft invoice created.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed creating invoice.');
    }
  };

  const handleIssue = async (invoiceId: string) => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await issueInvoice({ invoiceId }).unwrap();
      setBannerSuccess('Invoice issued, locked immutable, and PDF generated.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed issuing invoice.');
    }
  };

  const handleAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjInvoice) return;
    setBannerError(null);
    setBannerSuccess(null);
    const amountMinor = Math.round(Number(adjAmountBdt) * 100);
    const chosenApprover = approverId || (approvers[0]?.userId ?? '');
    if (!chosenApprover) {
      setBannerError('Select a distinct finance approver (maker-checker rule).');
      return;
    }
    try {
      await createAdjustment({
        invoiceId: adjInvoice.id,
        body: {
          adjustmentType: adjType,
          amountMinor,
          reason: adjReason.trim(),
          approvedByUserId: chosenApprover,
        },
      }).unwrap();
      setAdjInvoice(null);
      setAdjAmountBdt('');
      setAdjReason('');
      setBannerSuccess('Formal financial adjustment recorded.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed creating adjustment.');
    }
  };

  const columns: DataTableColumn<InvoiceDto>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice & Client',
      render: (row) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold">{row.invoiceNumber}</span>
            {row.status !== 'DRAFT' ? (
              <Badge tone="neutral">
                <Lock className="mr-1 h-2.5 w-2.5" aria-hidden="true" />
                Immutable
              </Badge>
            ) : null}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {row.tenantName ?? row.tenantId.slice(0, 8)} · Due {formatDhakaDateTime(row.dueAt)}
          </p>
        </div>
      ),
    },
    {
      key: 'amounts',
      header: 'Total / Balance Due',
      className: 'text-right',
      render: (row) => (
        <div className="text-xs tabular-nums">
          <p className="font-semibold">{formatMoney(row.adjustedTotalMinor)}</p>
          <p className="text-[11px] text-muted-foreground">
            Paid: {formatMoney(row.amountPaidMinor)} · Due: {formatMoney(row.balanceDueMinor)}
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
        <div className="flex flex-wrap justify-end gap-1.5">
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
          {canIssue && row.status === 'DRAFT' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={issuing}
              onClick={() => void handleIssue(row.id)}
            >
              <FileCheck2 className="h-3 w-3" aria-hidden="true" />
              <span>Issue & Lock</span>
            </Button>
          ) : null}
          {canIssue &&
          (row.status === 'ISSUED' || row.status === 'PARTIALLY_PAID' || row.status === 'OVERDUE') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAdjInvoice(row);
                setBannerError(null);
              }}
            >
              <Scale className="h-3 w-3" aria-hidden="true" />
              <span>Adjustment</span>
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <StateBoundary
      isLoading={invoicesQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void invoicesQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Operix SaaS Invoices & Immutable Ledger"
          description="Create BDT draft invoices, issue immutable PDF documents, and apply maker-checker Credit or Debit Notes."
          actions={
            <div className="flex flex-wrap gap-2">
              <NativeSelect
                aria-label="Filter invoice status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Statuses</option>
                <option value="DRAFT">DRAFT</option>
                <option value="ISSUED">ISSUED</option>
                <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                <option value="PAID">PAID</option>
                <option value="OVERDUE">OVERDUE</option>
              </NativeSelect>
              <PermissionGate allowed={canCreate}>
                <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Draft Invoice</span>
                </Button>
              </PermissionGate>
            </div>
          }
        />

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
            <CardTitle className="text-sm font-semibold">Invoices ({rows.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No invoices recorded"
              emptyDescription="Create a draft invoice or run a subscription billing cycle."
            />
          </CardContent>
        </Card>

        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create SaaS Draft Invoice</DialogTitle>
              <DialogDescription>
                Line items remain editable only while in DRAFT status. Issuing locks line items and creates an immutable PDF.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
              <FormField label="Client Workspace">
                <NativeSelect value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                  <option value="">Select client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.slug})
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Line Item Description">
                <Input value={description} onChange={(e) => setDescription(e.target.value)} required />
              </FormField>
              <div className="grid grid-cols-3 gap-2">
                <FormField label="Qty">
                  <Input
                    type="number"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    required
                  />
                </FormField>
                <FormField label="Unit Price (BDT)">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={unitPriceBdt}
                    onChange={(e) => setUnitPriceBdt(e.target.value)}
                    required
                  />
                </FormField>
                <FormField label="Discount (BDT)">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={discountBdt}
                    onChange={(e) => setDiscountBdt(e.target.value)}
                  />
                </FormField>
              </div>
              <FormField label="Due Date">
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
              </FormField>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creating...' : 'Save Draft'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(adjInvoice)} onOpenChange={(open) => !open && setAdjInvoice(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Formal Adjustment (Credit / Debit Note)</DialogTitle>
              <DialogDescription>
                Issued invoice {adjInvoice?.invoiceNumber} cannot be edited directly. Maker-checker requires a distinct approver.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(e) => void handleAdjustment(e)} className="space-y-3">
              <FormField label="Adjustment Type">
                <NativeSelect
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as FinancialAdjustmentType)}
                >
                  <option value="CREDIT_NOTE">CREDIT_NOTE (Reduce due)</option>
                  <option value="DEBIT_NOTE">DEBIT_NOTE (Add charge)</option>
                  <option value="WAIVER">WAIVER (Fee waiver)</option>
                </NativeSelect>
              </FormField>
              <FormField label="Amount (BDT)">
                <Input
                  type="number"
                  min="1"
                  step="0.01"
                  value={adjAmountBdt}
                  onChange={(e) => setAdjAmountBdt(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Second Approver (Maker-Checker)">
                <NativeSelect value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                  <option value="">Select distinct approver...</option>
                  {approvers.map((a) => (
                    <option key={a.userId} value={a.userId}>
                      {a.fullName} ({a.roleCodes.join(', ')})
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Audit Reason">
                <Input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Overage adjustment per SLA review"
                  required
                />
              </FormField>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAdjInvoice(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={adjusting}>
                  {adjusting ? 'Recording...' : 'Apply Adjustment'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </StateBoundary>
  );
}
