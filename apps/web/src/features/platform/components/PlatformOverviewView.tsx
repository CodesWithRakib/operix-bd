'use client';

import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Database,
  Flag,
  HardDrive,
  Plug,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Users,
  Webhook,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetPlatformHealthQuery, useGetPlatformSettingsQuery } from '../api/platform.api';

export function PlatformOverviewView() {
  const meQuery = useGetMeQuery();
  const healthQuery = useGetPlatformHealthQuery(undefined, { pollingInterval: 30_000 });
  const settingsQuery = useGetPlatformSettingsQuery();

  const me = meQuery.data?.data;
  const health = healthQuery.data?.data;
  const settings = settingsQuery.data?.data;
  const parsedErr = parseRtkError(healthQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Platform Operations Console"
        description="Strict isolation between internal core infrastructure (/health/ready) and third-party external provider telemetry."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void healthQuery.refetch();
              void settingsQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh Telemetry</span>
          </Button>
        }
      />

      {settings?.maintenanceMode ? (
        <Card className="border-amber-500/50 bg-amber-50/70 shadow-none dark:bg-amber-950/20">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Maintenance Mode Active:</strong>{' '}
                {settings.maintenanceMessage ??
                  'Non-admin mutating requests are returning HTTP 503 MAINTENANCE_MODE.'}
              </span>
            </div>
            <Link
              href="/platform/feature-flags"
              className="font-medium text-amber-900 underline dark:text-amber-200"
            >
              Manage Maintenance Window →
            </Link>
          </CardContent>
        </Card>
      ) : null}

      <StateBoundary
        isLoading={healthQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void healthQuery.refetch()}
        isEmpty={!healthQuery.isLoading && !parsedErr && !health}
        emptyTitle="Platform telemetry unavailable"
      >
        {health ? (
          <div className="space-y-4">
            <section data-testid="core-infra-section" className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-primary" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-foreground">
                    Core App Infrastructure (Governs /health/ready)
                  </h2>
                  <StatusBadge status={health.app.status} />
                </div>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  Uptime: {Math.floor(health.app.uptimeSeconds / 60)}m · Checked{' '}
                  {formatDhakaDateTime(health.checkedAt)}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="border-border/60 shadow-none">
                  <CardHeader className="pb-1.5">
                    <CardTitle className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Database className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        PostgreSQL 18
                      </span>
                      <StatusBadge status={health.app.database} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    Primary transactional store + FORCE RLS active.
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-none">
                  <CardHeader className="pb-1.5">
                    <CardTitle className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Redis Cache & BullMQ
                      </span>
                      <StatusBadge status={health.app.redis} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    Session revocation, feature flag cache, and job broker.
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-none">
                  <CardHeader className="pb-1.5">
                    <CardTitle className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <HardDrive className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Cloudflare R2 Storage
                      </span>
                      <StatusBadge status={health.app.r2} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    Attachments, call recordings, and report export artifacts.
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-none">
                  <CardHeader className="pb-1.5">
                    <CardTitle className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <RotateCcw className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Active Workers & DLQ
                      </span>
                      <Badge tone={health.dlqCount24h > 0 ? 'warning' : 'success'}>
                        DLQ 24h: {health.dlqCount24h}
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1 text-xs text-muted-foreground">
                    <p className="font-medium text-foreground tabular-nums">
                      {health.app.workersActive} queue workers heartbeating
                    </p>
                    <p className="truncate font-mono text-[11px]">
                      {health.app.workerNames.length > 0
                        ? health.app.workerNames.join(', ')
                        : 'No active worker heartbeats'}
                    </p>
                  </CardContent>
                </Card>
              </div>
            </section>

            <section data-testid="external-providers-section" className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Plug className="h-4 w-4 text-primary" aria-hidden="true" />
                    External Provider Health (Isolated from Core Readiness)
                  </h2>
                  <p className="text-[11px] text-muted-foreground">
                    Third-party Meta, Courier, SSLCommerz, or AI outages report here without
                    failing container /health/ready checks.
                  </p>
                </div>
                <Link
                  href="/platform/integrations"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Configure Providers →
                </Link>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {health.providers.map((provider) => (
                  <Card key={provider.provider} className="border-border/60 shadow-none">
                    <CardHeader className="pb-1.5">
                      <CardTitle className="flex items-center justify-between text-xs font-semibold">
                        <span>{provider.provider}</span>
                        <StatusBadge status={provider.healthStatus} />
                      </CardTitle>
                      <CardDescription className="text-[11px]">
                        24h failed webhooks:{' '}
                        <span className="font-medium tabular-nums">
                          {provider.recentWebhookFailures24h}
                        </span>
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="text-[11px] text-muted-foreground">
                      Last check:{' '}
                      {provider.lastCheckedAt
                        ? formatDhakaDateTime(provider.lastCheckedAt)
                        : 'Pending initial check'}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          </div>
        ) : null}
      </StateBoundary>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border/60 shadow-none">
          <CardHeader className="pb-1.5">
            <CardTitle className="flex items-center gap-2 text-xs font-semibold">
              <RotateCcw className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Dead-Letter & Queue Recovery
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link href="/platform/jobs" className="font-medium text-primary hover:underline">
              Inspect BullMQ & DLQ Jobs →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-none">
          <CardHeader className="pb-1.5">
            <CardTitle className="flex items-center gap-2 text-xs font-semibold">
              <Webhook className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Webhook Telemetry & Replay
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link href="/platform/webhooks" className="font-medium text-primary hover:underline">
              Inspect & Replay Webhooks →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-none">
          <CardHeader className="pb-1.5">
            <CardTitle className="flex items-center gap-2 text-xs font-semibold">
              <Flag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Flags & Maintenance Window
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link
              href="/platform/feature-flags"
              className="font-medium text-primary hover:underline"
            >
              Manage Feature Flags →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-none">
          <CardHeader className="pb-1.5">
            <CardTitle className="flex items-center gap-2 text-xs font-semibold">
              <ShieldAlert className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Users & Managed Tenants
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="tabular-nums">{me?.tenants.length ?? 0} workspaces</span>
            <Link href="/platform/users" className="font-medium text-primary hover:underline">
              <Users className="mr-1 inline h-3 w-3" aria-hidden="true" />
              Users →
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
