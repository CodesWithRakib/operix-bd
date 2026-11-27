'use client';

import Link from 'next/link';
import type { ClientProfitabilityDto } from '@operix/contracts';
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
  StateBoundary,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetFinanceProfitabilityQuery } from '../api/finance.api';

export function ClientProfitabilityView() {
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'netContributionMinor',
      initialSortOrder: 'desc',
    });

  const profQuery = useGetFinanceProfitabilityQuery({
    page,
    limit: 20,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const rows = profQuery.data?.data ?? [];
  const pagination = profQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : rows.length;
  const err = parseRtkError(profQuery.error);

  const columns: DataTableColumn<ClientProfitabilityDto>[] = [
    {
      key: 'tenantName',
      header: 'Client Workspace',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => (
        <div>
          <p className="text-xs font-medium">{row.tenantName}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.planName ?? 'No plan'}
          </p>
        </div>
      ),
    },
    {
      key: 'subStatus',
      header: 'Status',
      render: (row) => (
        <StatusBadge status={row.subscriptionStatus ?? 'DRAFT'} />
      ),
    },
    {
      key: 'saasMrrMinor',
      header: 'SaaS MRR / Invoiced',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <div className="text-xs tabular-nums">
          <p className="font-medium">{formatMoney(row.saasMrrMinor)}</p>
          <p className="text-[11px] text-muted-foreground">
            Billed: {formatMoney(row.saasInvoicedMinor)}
          </p>
        </div>
      ),
    },
    {
      key: 'allocatedStaffCostMinor',
      header: 'Allocated Staff Cost',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <div className="text-xs tabular-nums">
          <p>{formatMoney(row.allocatedStaffCostMinor)}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.assignedStaffCount} staff assigned
          </p>
        </div>
      ),
    },
    {
      key: 'directExpensesMinor',
      header: 'Direct Expenses',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs tabular-nums">{formatMoney(row.directExpensesMinor)}</span>
      ),
    },
    {
      key: 'netContributionMinor',
      header: 'Net Contribution',
      sortable: true,
      defaultSortOrder: 'desc',
      className: 'text-right',
      render: (row) => (
        <div className="text-xs tabular-nums">
          <p className={row.netContributionMinor >= 0 ? 'font-semibold text-emerald-700 dark:text-emerald-300' : 'font-semibold text-destructive'}>
            {formatMoney(row.netContributionMinor)}
          </p>
          <p className="text-[11px] text-muted-foreground">{row.marginPercent}% margin</p>
        </div>
      ),
    },
  ];

  return (
    <StateBoundary
      isLoading={profQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void profQuery.refetch()}
      isEmpty={false}
    >
      <div className="space-y-4">
        <PageHeader
          title="Client Contribution Profitability (P&L)"
          description="Per-client SaaS service contribution: SaaS Revenue minus Allocated Staff Cost minus Direct Expenses (seller COD strictly excluded)."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search client profitability"
                className="h-8 w-56 text-xs"
                placeholder="Search client or plan..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button asChild variant="outline" size="sm">
                <Link href="/app/finance/overview">← Finance Overview</Link>
              </Button>
            </div>
          }
        />

        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/45 px-4 py-2.5 text-xs text-muted-foreground">
          <Badge tone="info">Seller COD Excluded</Badge>
          <span>
            Contribution calculations reflect Operix SaaS fees (`invoices`/`subscriptions`), payroll (`salary_records`), and direct tenant-allocated `expenses`.
          </span>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">
              Workspace Profitability Breakdown ({totalCount})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              className="rounded-none border-0 border-t border-border/30"
              columns={columns}
              data={rows}
              getRowKey={(r) => r.tenantId}
              emptyTitle="No tenant workspaces available"
              emptyDescription="Onboarded client workspaces and SaaS subscriptions will appear here."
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
      </div>
    </StateBoundary>
  );
}
