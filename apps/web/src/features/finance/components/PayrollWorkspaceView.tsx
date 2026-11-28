'use client';

import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { computeSalaryNetPayMinor, type SalaryRecordDto, type SalaryStatus } from '@operix/contracts';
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
import { useGetEmployeesQuery } from '../../workforce/api/workforce.api';
import {
  useActOnSalaryRecordMutation,
  useGetPayrollQuery,
  useUpsertSalaryRecordMutation,
} from '../api/finance.api';

function currentPeriodMonth(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export function PayrollWorkspaceView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const [statusFilter, setStatusFilter] = useState('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'periodMonth',
      initialSortOrder: 'desc',
    });
  const [modalOpen, setModalOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [employeeId, setEmployeeId] = useState('');
  const [periodMonth, setPeriodMonth] = useState(currentPeriodMonth);
  const [baseBdt, setBaseBdt] = useState('35000');
  const [bonusBdt, setBonusBdt] = useState('0');
  const [deductionBdt, setDeductionBdt] = useState('0');

  const payrollQuery = useGetPayrollQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as SalaryStatus | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const employeesQuery = useGetEmployeesQuery({ page: 1, limit: 100 }, { skip: !modalOpen });
  const [upsertSalary, { isLoading: saving }] = useUpsertSalaryRecordMutation();
  const [actPayroll, { isLoading: acting }] = useActOnSalaryRecordMutation();

  const err = parseRtkError(payrollQuery.error);
  const rows = payrollQuery.data?.data ?? [];
  const pagination = payrollQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : rows.length;
  const employees = employeesQuery.data?.data ?? [];

  let previewNetMinor: number | null = null;
  try {
    previewNetMinor = computeSalaryNetPayMinor({
      baseSalaryMinor: Math.round(Number(baseBdt || '0') * 100),
      bonusMinor: Math.round(Number(bonusBdt || '0') * 100),
      deductionMinor: Math.round(Number(deductionBdt || '0') * 100),
    });
  } catch {
    previewNetMinor = null;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setBannerSuccess(null);
    const chosenEmp = employeeId || (employees[0]?.id ?? '');
    if (!chosenEmp) {
      setBannerError('Select an employee.');
      return;
    }
    try {
      await upsertSalary({
        employeeId: chosenEmp,
        periodMonth,
        baseSalaryMinor: Math.round(Number(baseBdt || '0') * 100),
        bonusMinor: Math.round(Number(bonusBdt || '0') * 100),
        deductionMinor: Math.round(Number(deductionBdt || '0') * 100),
      }).unwrap();
      setModalOpen(false);
      setBannerSuccess('Draft monthly salary record saved with server-verified net pay.');
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Failed saving salary record.');
    }
  };

  const handleAction = async (salaryRecordId: string, action: 'APPROVE' | 'MARK_PAID') => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await actPayroll({ salaryRecordId, body: { action } }).unwrap();
      setBannerSuccess(`Salary record updated (${action}).`);
    } catch (e2) {
      setBannerError(parseRtkError(e2)?.message ?? 'Action rejected.');
    }
  };

  const columns: DataTableColumn<SalaryRecordDto>[] = [
    {
      key: 'employeeName',
      header: 'Operix Staff Member',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => (
        <div>
          <p className="text-xs font-medium">{row.employeeName}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.employeeCode} · {row.designation} ({row.department ?? 'Ops'})
          </p>
        </div>
      ),
    },
    {
      key: 'periodMonth',
      header: 'Period',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (row) => <span className="text-xs tabular-nums">{row.periodMonth.slice(0, 7)}</span>,
    },
    {
      key: 'baseSalaryMinor',
      header: 'Base / Bonus / Ded.',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatMoney(row.baseSalaryMinor)} + {formatMoney(row.bonusMinor)} −{' '}
          {formatMoney(row.deductionMinor)}
        </span>
      ),
    },
    {
      key: 'netPayMinor',
      header: 'Net Pay',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs font-semibold tabular-nums">{formatMoney(row.netPayMinor)}</span>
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
            {row.status === 'DRAFT' ? (
              isSelf ? (
                <Badge tone="warning">2nd Approver Required</Badge>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={acting}
                  onClick={() => void handleAction(row.id, 'APPROVE')}
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Approve</span>
                </Button>
              )
            ) : null}
            {row.status === 'APPROVED' ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={acting}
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
      isLoading={payrollQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void payrollQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Operix Staff Payroll Ledger"
          description="Internal employee monthly compensation with server-computed net pay and maker-checker sign-off (PLATFORM_INTERNAL)."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search payroll"
                className="h-8 w-48 text-xs"
                placeholder="Search staff or code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <SelectField
                size="sm"
                aria-label="Filter payroll status"
                className="w-40"
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Statuses' },
                  { value: 'DRAFT', label: 'DRAFT' },
                  { value: 'APPROVED', label: 'APPROVED' },
                  { value: 'PAID', label: 'PAID' },
                ]}
              />
              <Button type="button" size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Record Salary</span>
              </Button>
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
            <CardTitle className="text-sm font-semibold">Salary Records ({totalCount})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.id}
              emptyTitle="No salary records found"
              emptyDescription="Record a monthly payroll entry for active Operix staff."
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

        <Sheet open={modalOpen} onOpenChange={setModalOpen}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Record / Update Monthly Salary</SheetTitle>
              <SheetDescription>
                Server computes net pay cleanly (`base + bonus - deduction`) and feeds client contribution profitability.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={(e) => void handleSave(e)} className="flex flex-1 flex-col">
              <SheetBody className="space-y-3">
                <FormField label="Employee" htmlFor="pay-employee">
                  <SelectField
                    id="pay-employee"
                    value={employeeId}
                    onValueChange={setEmployeeId}
                    options={[
                      { value: '', label: 'Select employee...' },
                      ...employees.map((emp) => ({
                        value: emp.id,
                        label: `${emp.fullName} (${emp.employeeCode} · ${emp.jobTitle})`,
                      })),
                    ]}
                  />
                </FormField>
                <FormField label="Period Month (YYYY-MM-01)" htmlFor="pay-period">
                  <Input
                    id="pay-period"
                    value={periodMonth}
                    onChange={(e) => setPeriodMonth(e.target.value)}
                    placeholder="2026-11-01"
                    required
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <FormField label="Base (BDT)" htmlFor="pay-base">
                    <Input
                      id="pay-base"
                      type="number"
                      min="0"
                      step="0.01"
                      value={baseBdt}
                      onChange={(e) => setBaseBdt(e.target.value)}
                      required
                    />
                  </FormField>
                  <FormField label="Bonus (BDT)" htmlFor="pay-bonus">
                    <Input
                      id="pay-bonus"
                      type="number"
                      min="0"
                      step="0.01"
                      value={bonusBdt}
                      onChange={(e) => setBonusBdt(e.target.value)}
                    />
                  </FormField>
                  <FormField label="Deduction (BDT)" htmlFor="pay-deduction">
                    <Input
                      id="pay-deduction"
                      type="number"
                      min="0"
                      step="0.01"
                      value={deductionBdt}
                      onChange={(e) => setDeductionBdt(e.target.value)}
                    />
                  </FormField>
                </div>
                <div className="rounded-xl bg-muted/45 px-3.5 py-2.5 text-xs">
                  Computed Net Pay:{' '}
                  <strong>
                    {previewNetMinor !== null ? formatMoney(previewNetMinor) : 'Invalid deduction'}
                  </strong>
                </div>
              </SheetBody>
              <SheetFooter>
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || previewNetMinor === null}>
                  {saving ? 'Saving...' : 'Save Draft'}
                </Button>
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>
      </div>
    </StateBoundary>
  );
}
