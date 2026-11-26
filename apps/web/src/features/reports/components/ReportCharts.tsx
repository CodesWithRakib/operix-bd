'use client';

import Link from 'next/link';
import { BarChart3, Clock, PackageCheck, TrendingUp } from 'lucide-react';
import type {
  ReportBreakdownItemDto,
  ReportKpiCardDto,
  ReportTimeBucketDto,
} from '@operix/contracts';
import { Card, CardContent, CardHeader, CardTitle, Progress } from '@operix/ui';

export function KpiCardsGrid({ cards }: { cards: ReportKpiCardDto[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((kpi, idx) => {
        const Icon = idx === 0 ? TrendingUp : idx === 1 ? PackageCheck : idx === 2 ? BarChart3 : Clock;
        return (
          <Card key={kpi.key} className="border-border/60 shadow-none">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{kpi.label}</span>
                <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-foreground">
                {kpi.formattedValue}
              </div>
              {kpi.subtitle ? (
                <p className="mt-1 text-[11px] text-muted-foreground">{kpi.subtitle}</p>
              ) : null}
              {kpi.linkHref ? (
                <Link
                  href={kpi.linkHref}
                  className="mt-2 inline-block text-[11px] font-medium text-primary hover:underline"
                >
                  Open queue →
                </Link>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function ReportSeriesChart({
  title,
  series,
  timezone,
}: {
  title: string;
  series: ReportTimeBucketDto[];
  timezone: string;
}) {
  const maxVolume = Math.max(
    1,
    ...series.map((s) => Math.max(s.ordersCount, s.conversationsCount, s.deliveredCount + s.returnedCount)),
  );

  return (
    <Card className="border-border/60 shadow-none">
      <CardHeader className="border-b border-border/50 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold">{title}</CardTitle>
          <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            Bucket TZ: {timezone}
          </span>
        </div>
      </CardHeader>
      <CardContent className="p-4">
        {series.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No time-series activity recorded inside the selected date window.
          </p>
        ) : (
          <div className="space-y-2.5">
            {series.map((bucket) => {
              const primaryMetric = Math.max(
                bucket.ordersCount,
                bucket.deliveredCount + bucket.returnedCount,
                bucket.conversationsCount,
              );
              const pct = Math.min(100, Math.round((primaryMetric / maxVolume) * 100));
              return (
                <div key={bucket.bucketDate} className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-foreground">
                      {bucket.label}
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-muted-foreground">
                      {bucket.ordersCount > 0 ? <span>Orders: {bucket.ordersCount}</span> : null}
                      {bucket.ordersGmvMinor > 0 ? (
                        <span>GMV: ৳ {(bucket.ordersGmvMinor / 100).toLocaleString('en-US')}</span>
                      ) : null}
                      {bucket.deliveredCount > 0 || bucket.returnedCount > 0 ? (
                        <span>
                          Delivered: {bucket.deliveredCount} · Returned: {bucket.returnedCount}
                        </span>
                      ) : null}
                      {bucket.conversationsCount > 0 ? (
                        <span>Chats: {bucket.conversationsCount}</span>
                      ) : null}
                      {bucket.slaMetCount > 0 || bucket.slaBreachedCount > 0 ? (
                        <span>
                          SLA Met: {bucket.slaMetCount} / Breach: {bucket.slaBreachedCount}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <Progress value={pct} />
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ReportBreakdownCard({
  title,
  items,
  emptyLabel = 'No breakdown records inside the selected window.',
}: {
  title: string;
  items: ReportBreakdownItemDto[];
  emptyLabel?: string;
}) {
  return (
    <Card className="border-border/60 shadow-none">
      <CardHeader className="border-b border-border/50 pb-3">
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-4">
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground">{emptyLabel}</p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => (
              <div
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs"
              >
                <span className="font-medium text-foreground">{item.label}</span>
                <div className="flex items-center gap-3 tabular-nums text-muted-foreground">
                  <span>
                    Count: <strong className="text-foreground">{item.count}</strong>
                    {item.secondaryCount !== undefined ? ` / ${item.secondaryCount}` : ''}
                  </span>
                  {item.amountMinor !== undefined ? (
                    <span>
                      ৳ {(item.amountMinor / 100).toLocaleString('en-US')}
                    </span>
                  ) : null}
                  {item.ratePercent !== undefined ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                      {item.ratePercent}%
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
