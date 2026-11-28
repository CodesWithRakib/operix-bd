'use client';

import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import type { ExpenseDto, ExpenseStatus, PermissionKey } from '@operix/contracts';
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
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetClientsQuery } from '../../clients/api/clients.api';
import {
  useActOnExpenseMutation,
  useCreateExpenseMutation,
  useCreateVendorMutation,
  useGetExpenseCategoriesQuery,
  useGetExpensesQuery,
  useGetVendorsQuery,
} from '../api/finance.api';

export function ExpensesWorkspaceView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const perms = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canCreate = perms.has('finance.expenses.create');
  const canApprove = perms.has('finance.expenses.approve');

  const [statusFilter, setStatusFilter] = useState<string>('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'incurredOn',
      initialSortOrder: 'desc',
    });
  const [createOpen, setCreateOpen] = useState(false);
  const [vendorOpen, setVendorOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [categoryId, setCategoryId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [allocatedTenantId, setAllocatedTenantId] = useState('');
  const [description, setDescription] = useState('');
  const [amountBdt, setAmountBdt] = useState('');
  const [incurredOn, setIncurredOn] = useState(() => new Date().toISOString().slice(0, 10));

  const [vendorName, setVendorName] = useState('');
  const [vendorPhone, setVendorPhone] = useState('');
  const [vendorEmail, setVendorEmail] = useState('');
  const [vendorTaxId, setVendorTaxId] = useState('');

  const expensesQuery = useGetExpensesQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as ExpenseStatus | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const categoriesQuery = useGetExpenseCategoriesQuery();
  const vendorsQuery = useGetVendorsQuery();
  const clientsQuery = useGetClientsQuery({ page: 1, limit: 100 }, { skip: !createOpen });

  const [createExpense, { isLoading: creatingExp }] = useCreateExpenseMutation();
  const [actOnExpense, { isLoading: actingExp }] = useActOnExpenseMutation();
  const [createVendor, { isLoading: creatingVendor }] = useCreateVendorMutation();

  const err = parseRtkError(expensesQuery.error);
  const categories = categoriesQuery.data?.data ?? [];
  const vendors = vendorsQuery.data?.data ?? [];
  const clients = clientsQuery.data?.data ?? [];
  const rows = expensesQuery.data?.data ?? [];
  const pagination = expensesQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : rows.length;

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setBannerSuccess(null);
    const amountMinor = Math.round(Number(amountBdt) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setBannerError('Amount must be greater than 0 BDT.');
      return;
    }
    try {
      await createExpense({
        categoryId: categoryId || (categories[0]?.id ?? ''),
        vendorId: vendorId || null,
        allocatedTenantId: allocatedTenantId || null,
        description: description.trim(),
        amountMinor,
        incurredOn,
        submitImmediately: true,
      }).unwrap();
      setCreateOpen(false);
      setDescription('');
      setAmountBdt('');
      setBannerSuccess('Expense submitted for maker-checker approval.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed submitting expense.');
    }
  };

  const handleAction = async (expenseId: string, action: 'APPROVE' | 'REJECT' | 'MARK_PAID') => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await actOnExpense({ expenseId, body: { action } }).unwrap();
      setBannerSuccess(`Expense updated (${action}).`);
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Action rejected.');
    }
  };

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    try {
      await createVendor({
        name: vendorName.trim(),
        contactPhone: vendorPhone.trim() || null,
        email: vendorEmail.trim() || null,
        taxId: vendorTaxId.trim() || null,
      }).unwrap();
      setVendorOpen(false);
      setVendorName('');
      setVendorPhone('');
      setVendorEmail('');
      setVendorTaxId('');
      setBannerSuccess('Vendor added.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed adding vendor.');
    }
  };

  const columns: DataTableColumn<ExpenseDto>[] = [
    {
      key: 'categoryName',
      header: 'Expense & Category',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => (
        <div>
          <p className="text-xs font-medium">{row.description}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.categoryName}
            {row.vendorName ? ` · ${row.vendorName}` : ''}
            {row.allocatedTenantName ? ` · Client: ${row.allocatedTenantName}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'incurredOn',
      header: 'Incurred Date',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (row) => <span className="text-xs tabular-nums">{row.incurredOn}</span>,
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
      key: 'actors',
      header: 'Maker / Checker',
      render: (row) => (
        <div className="text-[11px] text-muted-foreground">
          <p>By: {row.createdByName ?? row.createdBy.slice(0, 8)}</p>
          <p>Approved: {row.approvedByName ?? 'Pending'}</p>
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
      render: (row) => {
        const isSelf = me?.user.id === row.createdBy;
        return (
          <div className="flex justify-end gap-1.5">
            {canApprove && (row.status === 'DRAFT' || row.status === 'SUBMITTED') ? (
              isSelf ? (
                <Badge tone="warning">2nd Approver Required</Badge>
              ) : (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={actingExp}
                    onClick={() => void handleAction(row.id, 'APPROVE')}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Approve</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={actingExp}
                    onClick={() => void handleAction(row.id, 'REJECT')}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </>
              )
            ) : null}
            {canApprove && row.status === 'APPROVED' ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={actingExp}
                onClick={() => void handleAction(row.id, 'MARK_PAID')}
              >
                Mark Paid
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <StateBoundary
      isLoading={expensesQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void expensesQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Operix Operating Expenses & Maker-Checker"
          description="Internal corporate expenses with optional client allocation and two-actor approval control (staff-only)."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search expenses"
                className="h-8 w-48 text-xs"
                placeholder="Search description or vendor..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <SelectField
                size="sm"
                aria-label="Filter expense status"
                className="w-40"
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Statuses' },
                  { value: 'SUBMITTED', label: 'SUBMITTED' },
                  { value: 'APPROVED', label: 'APPROVED' },
                  { value: 'PAID', label: 'PAID' },
                  { value: 'REJECTED', label: 'REJECTED' },
                ]}
              />
              <PermissionGate allowed={canCreate}>
                <Button type="button" variant="outline" size="sm" onClick={() => setVendorOpen(true)}>
                  Add Vendor
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    if (!categoryId && categories[0]) setCategoryId(categories[0].id);
                    setCreateOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Submit Expense</span>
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
            <CardTitle className="text-sm font-semibold">
              Expense Ledger ({totalCount})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No expenses found"
              emptyDescription="Submit an operating expense to initiate maker-checker review."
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
              <SheetTitle>Submit Operating Expense</SheetTitle>
              <SheetDescription>
                A second finance or owner approver is required by database maker-checker constraint.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleCreateExpense(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Category" htmlFor="exp-category">
                  <SelectField
                    id="exp-category"
                    value={categoryId}
                    onValueChange={setCategoryId}
                    options={categories.map((c) => ({
                      value: c.id,
                      label: `${c.name} (${c.code})`,
                    }))}
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="Vendor (Optional)" htmlFor="exp-vendor">
                    <SelectField
                      id="exp-vendor"
                      value={vendorId}
                      onValueChange={setVendorId}
                      options={[
                        { value: '', label: 'None' },
                        ...vendors.map((v) => ({ value: v.id, label: v.name })),
                      ]}
                    />
                  </FormField>
                  <FormField label="Allocate to Client (Optional)" htmlFor="exp-tenant">
                    <SelectField
                      id="exp-tenant"
                      value={allocatedTenantId}
                      onValueChange={setAllocatedTenantId}
                      options={[
                        { value: '', label: 'General Overhead' },
                        ...clients.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                  </FormField>
                </div>
                <FormField label="Description" htmlFor="exp-description">
                  <Input
                    id="exp-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Cloudflare R2 & API Gateway Usage"
                    required
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="Amount (BDT)" htmlFor="exp-amount">
                    <Input
                      id="exp-amount"
                      type="number"
                      step="0.01"
                      min="1"
                      value={amountBdt}
                      onChange={(e) => setAmountBdt(e.target.value)}
                      required
                    />
                  </FormField>
                  <FormField label="Incurred Date" htmlFor="exp-incurred">
                    <Input
                      id="exp-incurred"
                      type="date"
                      value={incurredOn}
                      onChange={(e) => setIncurredOn(e.target.value)}
                      required
                    />
                  </FormField>
                </div>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creatingExp}>
                  {creatingExp ? 'Submitting...' : 'Submit Expense'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>

        <Sheet open={vendorOpen} onOpenChange={setVendorOpen}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Add Corporate Vendor</SheetTitle>
              <SheetDescription>Vendors appear when categorizing operating expenses.</SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleCreateVendor(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Vendor Name" htmlFor="vendor-name">
                  <Input id="vendor-name" value={vendorName} onChange={(e) => setVendorName(e.target.value)} required />
                </FormField>
                <FormField label="Phone" htmlFor="vendor-phone">
                  <Input id="vendor-phone" value={vendorPhone} onChange={(e) => setVendorPhone(e.target.value)} />
                </FormField>
                <FormField label="Email" htmlFor="vendor-email">
                  <Input id="vendor-email" type="email" value={vendorEmail} onChange={(e) => setVendorEmail(e.target.value)} />
                </FormField>
                <FormField label="Tax ID / BIN" htmlFor="vendor-tax">
                  <Input id="vendor-tax" value={vendorTaxId} onChange={(e) => setVendorTaxId(e.target.value)} />
                </FormField>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setVendorOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creatingVendor}>
                  {creatingVendor ? 'Saving...' : 'Create Vendor'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>
      </div>
    </StateBoundary>
  );
}
