'use client';

import { NotificationsCenterView } from '../../notifications/components/NotificationsCenterView';

import Link from 'next/link';
import { useMemo } from 'react';
import type { PermissionKey } from '@operix/contracts';
import { Bell, CheckCheck, FileCheck2, LifeBuoy, Settings2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetTicketsQuery } from '../../support/api/support.api';
import {
  useGetClientDetailQuery,
  useGetPortalApprovalsSummaryQuery,
} from '../api/clients.api';

export function PortalNotificationsView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = useMemo(
    () => new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key)),
    [me?.permissions],
  );

  const canDecideApprovals = permSet.has('portal.approvals.decide');
  const canReadTickets = permSet.has('support.tickets.read');
  const canReadClient = permSet.has('clients.read');

  const approvalsSummary = useGetPortalApprovalsSummaryQuery(
    { tenantId },
    { skip: !tenantId || !canDecideApprovals },
  );
  const ticketsQuery = useGetTicketsQuery(
    { tenantId, page: 1, limit: 20 },
    { skip: !tenantId || !canReadTickets },
  );
  const detailQuery = useGetClientDetailQuery(tenantId, {
    skip: !tenantId || !canReadClient,
  });

  const pendingApprovals = approvalsSummary.data?.data?.pendingCount ?? 0;
  const tickets = ticketsQuery.data?.data ?? [];
  const actionableTickets = tickets.filter(
    (t) => t.status === 'WAITING_ON_CLIENT' || (t.status === 'RESOLVED' && t.csatScore === null),
  );
  const detail = detailQuery.data?.data;
  const needsAgreement = Boolean(detail && !detail.latestAgreement);

  const isLoading =
    approvalsSummary.isLoading || ticketsQuery.isLoading || detailQuery.isLoading;

  const hasAlerts = pendingApprovals > 0 || actionableTickets.length > 0 || needsAgreement;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Portal Notifications"
        description="Actionable alerts requiring seller attention across approvals, support tickets, and agreements."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/portal/settings/notifications">
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Alert Preferences</span>
            </Link>
          </Button>
        }
      />

      <StateBoundary
        isLoading={isLoading}
        isEmpty={!hasAlerts}
        emptyTitle="All caught up"
        emptyDescription="No pending approvals, waiting support replies, or unsigned agreements right now."
      >
        <div className="space-y-3">
          {pendingApprovals > 0 ? (
            <Card className="border-amber-300 bg-amber-50/60">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <CheckCheck className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-amber-950">
                      {pendingApprovals} Pending Approval Decision
                      {pendingApprovals === 1 ? '' : 's'}
                    </p>
                    <p className="text-amber-800">
                      Approve or reject high-value cancellations, refunds, or policy updates.
                    </p>
                  </div>
                </div>
                <Button size="sm" asChild>
                  <Link href="/portal/approvals">Open Approvals Queue</Link>
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {needsAgreement ? (
            <Card className="border-sky-200 bg-sky-50/50">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <FileCheck2 className="h-4 w-4 text-sky-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-sky-950">
                      Service Agreement Pending Acceptance
                    </p>
                    <p className="text-sky-800">
                      Review and accept your managed operations agreement.
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="outline" asChild>
                  <Link href="/portal/agreement">Review Agreement</Link>
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {actionableTickets.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Support Tickets Needing Your Response or Rating</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border/50 text-xs">
                {actionableTickets.map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <LifeBuoy className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <div>
                        <Link
                          href={`/portal/tickets/${t.id}`}
                          className="font-medium text-foreground hover:underline"
                        >
                          <span className="mr-2 font-mono text-[11px] text-primary">
                            {t.ticketNumber}
                          </span>
                          {t.subject}
                        </Link>
                        <p className="text-[11px] text-muted-foreground">
                          {t.status === 'WAITING_ON_CLIENT'
                            ? 'Support team replied — awaiting your response'
                            : 'Resolved — please rate your support experience (CSAT)'}{' '}
                          · {formatDhakaDateTime(t.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={t.status} />
                      <Badge tone="warning">
                        {t.status === 'WAITING_ON_CLIENT' ? 'Reply Needed' : 'Rate CSAT'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </StateBoundary>

      <NotificationsCenterView isPortal />
    </div>
  );
}
