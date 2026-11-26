'use client';

import Link from 'next/link';
import type { ClientProfitabilityDto } from '@operix/contracts';
import {
  Badge,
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
import { formatMoney } from '../../../lib/money';
import { useGetFinanceProfitabilityQuery } from '../api/finance.api';

export function ClientProfitabilityView() {
  const profQuery = useGetFinanceProfitabilityQuery({});
  const rows = profQuery.data?.data ?? [];
  const err = parseRtkError(profQuery.error);

  const columns: DataTableColumn<ClientProfitabilityDto>[] = [
    {
      key: 'tenantName',
      header: 'Client Workspace',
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
      key: 'saasMrr',
      header: 'SaaS MRR / Invoiced',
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
      key: 'staffCost',
      header: 'Allocated Staff Cost',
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
      key: 'directExp',
      header: 'Direct Expenses',
      className: 'text-right',
      render: (row) => (
        <span className="text-xs tabular-nums">{formatMoney(row.directExpensesMinor)}</span>
      ),
    },
    {
      key: 'contribution',
      header: 'Net Contribution',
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
            <Link
              href="/app/finance/overview"
              className="inline-flex h-8 items-center rounded-lg border border-border/60 px-3 text-xs font-medium hover:bg-muted/50"
            >
              ← Finance Overview
            </Link>
          }
        />

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
          <Badge tone="info">Seller COD Excluded</Badge>
          <span>
            Contribution calculations reflect Operix SaaS fees (`invoices`/`subscriptions`), payroll (`salary_records`), and direct tenant-allocated `expenses`.
          </span>
        </div>

        <Card className="border-border/60 shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold">
              Workspace Profitability Breakdown ({rows.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              columns={columns}
              data={rows}
              getRowKey={(r) => r.tenantId}
              emptyTitle="No tenant workspaces available"
              emptyDescription="Onboarded client workspaces and SaaS subscriptions will appear here."
            />
          </CardContent>
        </Card>
      </div>
    </StateBoundary>
  );
}
