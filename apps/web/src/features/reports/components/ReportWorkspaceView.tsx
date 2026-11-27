'use client';

import { useState } from 'react';
import { Clock, Download, Info } from 'lucide-react';
import {
  formatDateInTimezone,
  type PermissionKey,
  type ReportGroupBy,
  type ReportKey,
  type ReportPayloadDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  FormField,
  Input,
  PageHeader,
  SelectField,
  StateBoundary,
  ToggleGroup,
  ToggleGroupItem,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetReportQuery, useReportsTenantContext } from '../api/reports.api';
import { DataCompletenessBanner } from './DataCompletenessBanner';
import { ExportDrawer } from './ExportDrawer';
import {
  KpiCardsGrid,
  ReportBreakdownCard,
  ReportSeriesChart,
} from './ReportCharts';

const REPORT_META: Record<ReportKey, { title: string; subtitle: string; seriesTitle: string; breakdownTitle: string; secondaryTitle?: string }> = {
  operations: {
    title: 'Operations & SLA Analytics',
    subtitle: 'Unified order volume, COD confirmation, courier delivery, inbox FRT, and SLA health.',
    seriesTitle: 'Daily / Period Operational Activity',
    breakdownTitle: 'Quality & Shipment Completeness Breakdown',
  },
  orders: {
    title: 'Orders, GMV & Channel Mix Report',
    subtitle: 'Merchandise GMV, COD collectible value, repeat customer rate, and channel attribution.',
    seriesTitle: 'Orders & Merchandise GMV Trend',
    breakdownTitle: 'Orders by Lifecycle Status',
    secondaryTitle: 'Orders by Source Channel',
  },
  courier: {
    title: 'Courier Delivery, RTO & Settlement Report',
    subtitle: 'Delivery success rate excluding IN_TRANSIT/UNKNOWN, RTO rates, and net COD settled.',
    seriesTitle: 'Delivered vs Returned Shipments Trend',
    breakdownTitle: 'Performance by Courier Provider',
  },
  staff: {
    title: 'Operix Staff Utilization & QA Pairing',
    subtitle: 'Internal staff shift attendance, task completion, and QA review averages (staff-only).',
    seriesTitle: 'Period Utilization Trend',
    breakdownTitle: 'Staff Member Tasks Completed & QA Avg Score',
  },
  clients: {
    title: 'Client Subscriptions, Quotas & SLA Compliance',
    subtitle: 'Cross-client plan quota utilization and operational adherence.',
    seriesTitle: 'Client Usage Trend',
    breakdownTitle: 'Tenant Orders Quota Utilization',
  },
  finance: {
    title: 'Operix SaaS Revenue & Client Contribution',
    subtitle: 'Operix internal SaaS MRR and staff allocation cost — strictly excluding seller COD GMV.',
    seriesTitle: 'SaaS Revenue Trend',
    breakdownTitle: 'Client Gross Contribution Breakdown',
  },
};

export function ReportWorkspaceContent({
  report,
  mode,
  onOpenExportDrawer,
  canExport,
}: {
  report: ReportPayloadDto;
  mode: 'staff' | 'portal';
  onOpenExportDrawer: () => void;
  canExport: boolean;
}) {
  const meta = REPORT_META[report.reportKey];
  const courierLink = mode === 'portal' ? '/portal/courier' : '/app/operations/courier';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/45 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">
            <Clock className="mr-1 h-3 w-3" />
            Timezone: {report.timezone}
          </Badge>
          <Badge tone="info">{report.currency}</Badge>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Info className="h-3.5 w-3.5 text-primary" />
            {report.scopeLabel}
          </span>
        </div>
        {canExport ? (
          <Button type="button" size="sm" variant="outline" onClick={onOpenExportDrawer}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Async Export (CSV / XLSX / PDF)
          </Button>
        ) : null}
      </div>

      {!report.isPlatformInternal ? (
        <DataCompletenessBanner
          dataCompleteness={report.dataCompleteness}
          courierHref={courierLink}
        />
      ) : null}

      <KpiCardsGrid cards={report.kpis} />

      {report.series.length > 0 ? (
        <ReportSeriesChart
          title={meta.seriesTitle}
          series={report.series}
          timezone={report.timezone}
        />
      ) : null}

      <div className={`grid gap-4 ${report.secondaryBreakdown.length > 0 ? 'lg:grid-cols-2' : ''}`}>
        <ReportBreakdownCard title={meta.breakdownTitle} items={report.breakdown} />
        {report.secondaryBreakdown.length > 0 ? (
          <ReportBreakdownCard
            title={meta.secondaryTitle ?? 'Secondary Breakdown'}
            items={report.secondaryBreakdown}
          />
        ) : null}
      </div>
    </div>
  );
}

export function ReportWorkspaceView({
  initialReportKey,
  mode = 'staff',
}: {
  initialReportKey: ReportKey;
  mode?: 'staff' | 'portal';
}) {
  const { me, tenantId, awaitingTenant } = useReportsTenantContext();
  const perms = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canExport = perms.has('reports.export');

  const todayDhaka = formatDateInTimezone(new Date(), 'Asia/Dhaka');
  const thirtyAgoDhaka = formatDateInTimezone(
    new Date(Date.now() - 29 * 86_400_000),
    'Asia/Dhaka',
  );

  const [reportKey, setReportKey] = useState<ReportKey>(initialReportKey);
  const [dateFrom, setDateFrom] = useState(thirtyAgoDhaka);
  const [dateTo, setDateTo] = useState(todayDhaka);
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('day');
  const [exportDrawerOpen, setExportDrawerOpen] = useState(false);

  const reportQuery = useGetReportQuery(
    {
      reportKey,
      tenantId: tenantId || undefined,
      dateFrom,
      dateTo,
      groupBy,
    },
    { skip: awaitingTenant },
  );

  const report = reportQuery.data?.data ?? null;
  const errInfo = reportQuery.error ? parseRtkError(reportQuery.error) : null;
  const isForbidden = errInfo?.status === 403 || errInfo?.code === 'PERMISSION_DENIED';
  const meta = REPORT_META[reportKey];

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'portal' ? 'Seller Business Reports' : meta.title}
        description={
          mode === 'portal'
            ? 'Asia/Dhaka timezone-aligned order, COD, and courier delivery reports with async export downloads.'
            : meta.subtitle
        }
        actions={
          canExport ? (
            <Button size="sm" onClick={() => setExportDrawerOpen(true)}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export Drawer
            </Button>
          ) : null
        }
      />

      {mode === 'portal' ? (
        <ToggleGroup
          type="single"
          aria-label="Portal report view"
          value={reportKey}
          onValueChange={(val) => {
            if (val) setReportKey(val as ReportKey);
          }}
        >
          <ToggleGroupItem value="operations">Operations Summary</ToggleGroupItem>
          <ToggleGroupItem value="orders">Orders & GMV</ToggleGroupItem>
          <ToggleGroupItem value="courier">Courier & RTO</ToggleGroupItem>
        </ToggleGroup>
      ) : null}

      <Card>
        <CardContent className="grid gap-3 p-3.5 sm:grid-cols-4">
          <FormField label="Date From (Local)" htmlFor="report-date-from">
            <Input
              id="report-date-from"
              type="date"
              aria-label="Date From"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </FormField>
          <FormField label="Date To (Local)" htmlFor="report-date-to">
            <Input
              id="report-date-to"
              type="date"
              aria-label="Date To"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </FormField>
          <FormField label="Bucket Grouping" htmlFor="report-group-by">
            <SelectField
              id="report-group-by"
              aria-label="Bucket Grouping"
              value={groupBy}
              onValueChange={(v) => setGroupBy(v as ReportGroupBy)}
              options={[
                { value: 'day', label: 'Daily' },
                { value: 'week', label: 'Weekly' },
                { value: 'month', label: 'Monthly' },
              ]}
            />
          </FormField>
          <div className="flex items-end justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setDateFrom(todayDhaka);
                setDateTo(todayDhaka);
              }}
            >
              Today
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setDateFrom(thirtyAgoDhaka);
                setDateTo(todayDhaka);
              }}
            >
              Last 30d
            </Button>
          </div>
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={awaitingTenant || reportQuery.isLoading}
        isForbidden={isForbidden}
        errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
        requestId={errInfo?.requestId}
        onRetry={() => void reportQuery.refetch()}
        isEmpty={!report}
        emptyTitle="No report analytics in selected range"
      >
        {report ? (
          <ReportWorkspaceContent
            report={report}
            mode={mode}
            canExport={canExport}
            onOpenExportDrawer={() => setExportDrawerOpen(true)}
          />
        ) : null}
      </StateBoundary>

      <ExportDrawer
        open={exportDrawerOpen}
        onClose={() => setExportDrawerOpen(false)}
        tenantId={tenantId}
        awaitingTenant={awaitingTenant}
        reportKey={reportKey}
        dateFrom={dateFrom}
        dateTo={dateTo}
        groupBy={groupBy}
        timezone={report?.timezone ?? 'Asia/Dhaka'}
      />
    </div>
  );
}
