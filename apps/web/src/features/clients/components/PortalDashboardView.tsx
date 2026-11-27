'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { useLocale } from 'next-intl';
import type { PermissionKey } from '@operix/contracts';
import type { SupportedLocale } from '@operix/config';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCheck,
  FileCheck2,
  LifeBuoy,
  MessageSquareDot,
  Settings2,
  Shield,
  Users,
} from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  Progress,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetReportQuery } from '../../reports/api/reports.api';
import { KpiCardsGrid } from '../../reports/components/ReportCharts';
import { useGetCurrentSubscriptionQuery } from '../../subscriptions/api/subscriptions.api';
import { useGetTicketsQuery } from '../../support/api/support.api';
import { useGetPortalApprovalsSummaryQuery } from '../api/clients.api';

export function PortalDashboardView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const permSet = useMemo(
    () => new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key)),
    [me?.permissions],
  );
  const canDecideApprovals = permSet.has('portal.approvals.decide');
  const canReadOpsReports = permSet.has('reports.operations.read');
  const canReadSubs = permSet.has('subscriptions.read');
  const canReadTickets = permSet.has('support.tickets.read');
  const canReadInbox = permSet.has('inbox.conversations.read');
  const canManageTeam = permSet.has('portal.members.manage');

  const subQuery = useGetCurrentSubscriptionQuery(
    { tenantId: activeTenantId },
    { skip: !activeTenantId || !canReadSubs },
  );
  const approvalsSummaryQuery = useGetPortalApprovalsSummaryQuery(
    { tenantId: activeTenantId },
    { skip: !activeTenantId || !canDecideApprovals },
  );
  const opsReportQuery = useGetReportQuery(
    { reportKey: 'operations', tenantId: activeTenantId, groupBy: 'day' },
    { skip: !activeTenantId || !canReadOpsReports },
  );
  const ticketsQuery = useGetTicketsQuery(
    { tenantId: activeTenantId, page: 1, limit: 4 },
    { skip: !activeTenantId || !canReadTickets },
  );

  const subUsage = subQuery.data?.data;
  const approvalsSummary = approvalsSummaryQuery.data?.data;
  const opsReport = opsReportQuery.data?.data;
  const recentTickets = ticketsQuery.data?.data ?? [];

  const portalKpis = useMemo(() => {
    if (!opsReport) return [];
    const portalHrefMap: Record<string, string> = {
      '/app/operations/orders': '/portal/orders',
      '/app/operations/courier': '/portal/courier',
      '/app/inbox/all': '/portal/inbox',
      '/app/operations/verification': '/portal/orders',
    };
    return opsReport.kpis.map((card) => ({
      ...card,
      linkHref: card.linkHref ? (portalHrefMap[card.linkHref] ?? '/portal/reports') : undefined,
    }));
  }, [opsReport]);

  const renderQuotaBar = (
    label: string,
    used: number,
    limit: number,
    percent: number,
    warningLevel: 'OK' | 'WARNING_80' | 'LIMIT_100',
  ) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {used} / {limit} ({percent}%)
        </span>
      </div>
      <Progress
        aria-label={`${label} usage (${percent}%)`}
        value={percent}
        indicatorClassName={
          warningLevel === 'LIMIT_100'
            ? 'bg-rose-600'
            : warningLevel === 'WARNING_80'
              ? 'bg-amber-600'
              : 'bg-primary'
        }
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Seller Portal"
        description="Operational snapshot, pending seller approvals, subscription quotas, and support requests."
        actions={
          canReadTickets ? (
            <Button size="sm" variant="outline" asChild>
              <Link href="/portal/tickets">
                <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Support Tickets</span>
              </Link>
            </Button>
          ) : null
        }
      />

      {canDecideApprovals && (approvalsSummary?.pendingCount ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {approvalsSummary?.pendingCount} Pending Seller Approval
                {(approvalsSummary?.pendingCount ?? 0) === 1 ? '' : 's'}
              </p>
              <p className="text-[11px] text-amber-800">
                High-value order cancellations, refund executions, and policy changes await your decision.
              </p>
            </div>
          </div>
          <Button size="sm" asChild>
            <Link href="/portal/approvals">
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Review Approvals</span>
            </Link>
          </Button>
        </div>
      ) : null}

      {portalKpis.length > 0 ? <KpiCardsGrid cards={portalKpis} /> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Organization & Quick Access</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {me?.tenants.map((tenant) => (
              <div
                key={tenant.id}
                className="flex items-center justify-between rounded border border-border/60 px-3 py-2"
              >
                <div>
                  <p className="font-medium text-foreground">{tenant.name}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">{tenant.slug}</p>
                </div>
                <StatusBadge status={tenant.status} />
              </div>
            ))}
            <div className="flex flex-wrap gap-2 pt-1">
              {canDecideApprovals ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/portal/approvals">
                    <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Approvals ({approvalsSummary?.pendingCount ?? 0})</span>
                  </Link>
                </Button>
              ) : null}
              {canReadInbox ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/portal/inbox">
                    <MessageSquareDot className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Customer Inbox</span>
                  </Link>
                </Button>
              ) : null}
              {canManageTeam ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/portal/team">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Manage Team</span>
                  </Link>
                </Button>
              ) : null}
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/settings/business">
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Business Settings</span>
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/agreement">
                  <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Agreement & Hours</span>
                </Link>
              </Button>
              {canReadOpsReports ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/portal/reports">
                    <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Business Reports</span>
                  </Link>
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {canReadSubs ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Subscription & Monthly Quota Usage</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <StateBoundary
                isLoading={subQuery.isLoading}
                isEmpty={!subUsage}
                emptyTitle="No active subscription loaded"
              >
                {subUsage ? (
                  <>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-foreground">
                          {subUsage.subscription.planName}
                        </p>
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          {formatMoney(subUsage.subscription.monthlyPriceMinor, locale)} /{' '}
                          {subUsage.subscription.billingCycle}
                        </p>
                      </div>
                      <StatusBadge status={subUsage.subscription.status} />
                    </div>
                    {renderQuotaBar(
                      'Monthly Orders Quota',
                      subUsage.quotas.orders.used,
                      subUsage.quotas.orders.limit,
                      subUsage.quotas.orders.percent,
                      subUsage.quotas.orders.warningLevel,
                    )}
                    {renderQuotaBar(
                      'Conversations Quota',
                      subUsage.quotas.conversations.used,
                      subUsage.quotas.conversations.limit,
                      subUsage.quotas.conversations.percent,
                      subUsage.quotas.conversations.warningLevel,
                    )}
                    {renderQuotaBar(
                      'COD Verification Calls',
                      subUsage.quotas.codCalls.used,
                      subUsage.quotas.codCalls.limit,
                      subUsage.quotas.codCalls.percent,
                      subUsage.quotas.codCalls.warningLevel,
                    )}
                  </>
                ) : null}
              </StateBoundary>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {canReadTickets ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Recent Support Tickets</span>
            </CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/portal/tickets">View all</Link>
            </Button>
          </CardHeader>
          <CardContent className="text-xs">
            <StateBoundary
              isLoading={ticketsQuery.isLoading}
              isEmpty={recentTickets.length === 0}
              emptyTitle="No support tickets yet"
              emptyDescription="Need help from Operix BD operations? Open a support ticket anytime."
            >
              <div className="divide-y divide-border/50">
                {recentTickets.map((ticket) => (
                  <Link
                    key={ticket.id}
                    href={`/portal/tickets/${ticket.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 transition-colors hover:bg-muted/40 px-1 rounded"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        <span className="mr-2 font-mono text-[11px] text-muted-foreground">
                          {ticket.ticketNumber}
                        </span>
                        {ticket.subject}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Updated {formatDhakaDateTime(ticket.updatedAt)} · {ticket.messageCount}{' '}
                        message{ticket.messageCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={ticket.priority} />
                      <StatusBadge status={ticket.status} />
                    </div>
                  </Link>
                ))}
              </div>
            </StateBoundary>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
