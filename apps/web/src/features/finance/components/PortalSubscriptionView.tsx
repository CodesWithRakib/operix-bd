'use client';

import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetCurrentSubscriptionQuery } from '../../subscriptions/api/subscriptions.api';

export function PortalSubscriptionView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const subQuery = useGetCurrentSubscriptionQuery(
    { tenantId: activeTenantId },
    { skip: !activeTenantId },
  );
  const sub = subQuery.data?.data;
  const err = parseRtkError(subQuery.error);

  return (
    <StateBoundary
      isLoading={meQuery.isLoading || subQuery.isLoading}
      isForbidden={err?.status === 403}
      errorMessage={err && err.status !== 403 ? err.message : null}
      requestId={err?.requestId}
      onRetry={() => void subQuery.refetch()}
      isEmpty={!sub}
    >
      {sub ? (
        <div className="space-y-4">
          <PageHeader
            title="Subscription Plan & Monthly Quotas"
            description="Active Operix BD plan tier, included orders/conversations/calls allowances, and billing period."
            actions={
              <Link
                href="/portal/invoices"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground"
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>View Invoices & Pay →</span>
              </Link>
            }
          />

          <Card className="border-border/60 shadow-none">
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm font-semibold">
                <span>
                  {sub.subscription.planName ?? sub.subscription.planCode} ({sub.subscription.billingCycle})
                </span>
                <StatusBadge status={sub.subscription.status} />
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-border/60 p-3">
                <p className="text-muted-foreground">Status & Plan Code</p>
                <p className="mt-1 text-base font-semibold tabular-nums">
                  {sub.subscription.planCode}
                </p>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <p className="text-muted-foreground">Current Period Start</p>
                <p className="mt-1 font-medium">
                  {sub.subscription.currentPeriodStart
                    ? formatDhakaDateTime(sub.subscription.currentPeriodStart)
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <p className="text-muted-foreground">Renewal Date</p>
                <p className="mt-1 font-medium">
                  {sub.subscription.currentPeriodEnd
                    ? formatDhakaDateTime(sub.subscription.currentPeriodEnd)
                    : '—'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/60 shadow-none">
            <CardHeader>
              <CardTitle className="text-sm font-semibold">Period Quota Usage</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  { metricKey: 'Orders', quota: sub.quotas.orders },
                  { metricKey: 'Conversations', quota: sub.quotas.conversations },
                  { metricKey: 'COD Calls', quota: sub.quotas.codCalls },
                ] as const
              ).map(({ metricKey, quota }) => (
                <div key={metricKey} className="rounded-lg border border-border/60 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{metricKey}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {quota.used} / {quota.limit} ({quota.percent}%)
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.min(100, quota.percent)}%` }}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </StateBoundary>
  );
}
