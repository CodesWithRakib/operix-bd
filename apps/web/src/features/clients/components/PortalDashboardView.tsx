'use client';

import Link from 'next/link';
import { useLocale } from 'next-intl';
import { BarChart3, Building2, FileCheck2, Shield, Users } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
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
import { formatMoney } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetCurrentSubscriptionQuery } from '../../subscriptions/api/subscriptions.api';

export function PortalDashboardView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const subQuery = useGetCurrentSubscriptionQuery(
    { tenantId: activeTenantId },
    { skip: !activeTenantId },
  );
  const subUsage = subQuery.data?.data;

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
      <PageHeader title="Seller Portal" />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Organization Access</span>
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
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/team">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manage Team</span>
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/agreement">
                  <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Agreement & Hours</span>
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/reports">
                  <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Business Reports</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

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
                      <p className="font-semibold text-foreground">{subUsage.subscription.planName}</p>
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {formatMoney(subUsage.subscription.monthlyPriceMinor, locale)} / {subUsage.subscription.billingCycle}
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
      </div>
    </div>
  );
}
