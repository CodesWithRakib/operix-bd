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
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });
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
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const clientsQuery = useGetClientsQuery({ page: 1, limit: 100 }, { skip: !createOpen });
  const approversQuery = useGetInvoiceApproversQuery(undefined, { skip: !adjInvoice });

  const [createInvoice, { isLoading: creating }] = useCreateInvoiceMutation();
  const [issueInvoice, { isLoading: issuing }] = useIssueInvoiceMutation();
  const [createAdjustment, { isLoading: adjusting }] = useCreateAdjustmentMutation();

  const err = parseRtkError(invoicesQuery.error);
  const rows = invoicesQuery.data?.data ?? [];
  const pagination = invoicesQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : rows.length;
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
      sortable: true,
      defaultSortOrder: 'asc',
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
      key: 'totalMinor',
      header: 'Total / Balance Due',
      sortable: true,
      defaultSortOrder: 'desc',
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
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          {row.pdfDownloadUrl ? (
            <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[11px]">
              <a href={row.pdfDownloadUrl} target="_blank" rel="noreferrer">
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>PDF</span>
              </a>
            </Button>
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
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search invoices"
                className="h-8 w-48 text-xs"
                placeholder="Search invoice # or client..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <SelectField
                size="sm"
                aria-label="Filter invoice status"
                className="w-40"
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Statuses' },
                  { value: 'DRAFT', label: 'DRAFT' },
                  { value: 'ISSUED', label: 'ISSUED' },
                  { value: 'PARTIALLY_PAID', label: 'PARTIALLY PAID' },
                  { value: 'PAID', label: 'PAID' },
                  { value: 'OVERDUE', label: 'OVERDUE' },
                ]}
              />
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
            <CardTitle className="text-sm font-semibold">Invoices ({totalCount})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No invoices recorded"
              emptyDescription="Create a draft invoice or run a subscription billing cycle."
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

        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Create SaaS Draft Invoice</SheetTitle>
              <SheetDescription>
                Line items remain editable only while in DRAFT status. Issuing locks line items and creates an immutable PDF.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleCreate(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Client Workspace" htmlFor="inv-tenant">
                  <SelectField
                    id="inv-tenant"
                    value={tenantId}
                    onValueChange={setTenantId}
                    options={[
                      { value: '', label: 'Select client...' },
                      ...clients.map((c) => ({
                        value: c.id,
                        label: `${c.name} (${c.slug})`,
                      })),
                    ]}
                  />
                </FormField>
                <FormField label="Line Item Description" htmlFor="inv-description">
                  <Input
                    id="inv-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <FormField label="Qty" htmlFor="inv-qty">
                    <Input
                      id="inv-qty"
                      type="number"
                      min="1"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      required
                    />
                  </FormField>
                  <FormField label="Unit Price (BDT)" htmlFor="inv-unit-price">
                    <Input
                      id="inv-unit-price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={unitPriceBdt}
                      onChange={(e) => setUnitPriceBdt(e.target.value)}
                      required
                    />
                  </FormField>
                  <FormField label="Discount (BDT)" htmlFor="inv-discount">
                    <Input
                      id="inv-discount"
                      type="number"
                      min="0"
                      step="0.01"
                      value={discountBdt}
                      onChange={(e) => setDiscountBdt(e.target.value)}
                    />
                  </FormField>
                </div>
                <FormField label="Due Date" htmlFor="inv-due-date">
                  <Input
                    id="inv-due-date"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                  />
                </FormField>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creating...' : 'Save Draft'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>

        <Sheet open={Boolean(adjInvoice)} onOpenChange={(open) => !open && setAdjInvoice(null)}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Record Formal Adjustment (Credit / Debit Note)</SheetTitle>
              <SheetDescription>
                Issued invoice {adjInvoice?.invoiceNumber} cannot be edited directly. Maker-checker requires a distinct approver.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleAdjustment(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Adjustment Type" htmlFor="adj-type">
                  <SelectField
                    id="adj-type"
                    value={adjType}
                    onValueChange={(v) => setAdjType(v as FinancialAdjustmentType)}
                    options={[
                      { value: 'CREDIT_NOTE', label: 'CREDIT_NOTE (Reduce due)' },
                      { value: 'DEBIT_NOTE', label: 'DEBIT_NOTE (Add charge)' },
                      { value: 'WAIVER', label: 'WAIVER (Fee waiver)' },
                    ]}
                  />
                </FormField>
                <FormField label="Amount (BDT)" htmlFor="adj-amount">
                  <Input
                    id="adj-amount"
                    type="number"
                    min="1"
                    step="0.01"
                    value={adjAmountBdt}
                    onChange={(e) => setAdjAmountBdt(e.target.value)}
                    required
                  />
                </FormField>
                <FormField label="Second Approver (Maker-Checker)" htmlFor="adj-approver">
                  <SelectField
                    id="adj-approver"
                    value={approverId}
                    onValueChange={setApproverId}
                    options={[
                      { value: '', label: 'Select distinct approver...' },
                      ...approvers.map((a) => ({
                        value: a.userId,
                        label: `${a.fullName} (${a.roleCodes.join(', ')})`,
                      })),
                    ]}
                  />
                </FormField>
                <FormField label="Audit Reason" htmlFor="adj-reason">
                  <Input
                    id="adj-reason"
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Overage adjustment per SLA review"
                    required
                  />
                </FormField>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setAdjInvoice(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={adjusting}>
                  {adjusting ? 'Recording...' : 'Apply Adjustment'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>
      </div>
    </StateBoundary>
  );
}
