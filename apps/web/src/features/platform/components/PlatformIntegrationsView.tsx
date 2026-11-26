'use client';

import { useState } from 'react';
import type { ProviderHealthDto, ProviderHealthStatus } from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { Plug, RefreshCw } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import {
  useGetPlatformIntegrationsQuery,
  useUpdatePlatformIntegrationMutation,
} from '../api/platform.api';

const HEALTH_OPTIONS: ProviderHealthStatus[] = [
  'UP',
  'DEGRADED',
  'DOWN',
  'UNKNOWN',
  'NOT_CONFIGURED',
];

export function PlatformIntegrationsView() {
  const query = useGetPlatformIntegrationsQuery();
  const [updateIntegration, { isLoading: isUpdating }] = useUpdatePlatformIntegrationMutation();
  const [statusEdits, setStatusEdits] = useState<Record<string, ProviderHealthStatus>>({});
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const items = query.data?.data ?? [];
  const parsedErr = parseRtkError(query.error);

  const handleSave = async (provider: ProviderHealthDto) => {
    setBanner(null);
    const nextStatus = statusEdits[provider.provider] ?? provider.healthStatus;
    try {
      await updateIntegration({
        provider: provider.provider,
        body: {
          healthStatus: nextStatus,
          reason: `Operator status synchronization for ${provider.provider}`,
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `${provider.provider} health status updated to ${nextStatus}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? `Unable to update ${provider.provider}.`,
      });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Global Provider Integrations"
        description="App-level configuration and isolated health state for Meta Graph, WhatsApp Cloud, BD Couriers, SSLCommerz, SMTP Email, and AI Adapters."
        actions={
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      {banner ? (
        <div
          role="status"
          className={
            banner.tone === 'ok'
              ? 'rounded-xl border border-emerald-500/40 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'rounded-xl border border-rose-500/40 bg-rose-50/70 px-3 py-2 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
          }
        >
          {banner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={!query.isLoading && !parsedErr && items.length === 0}
        emptyTitle="No integration configurations found"
      >
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const selectedStatus = statusEdits[item.provider] ?? item.healthStatus;
            const changed = selectedStatus !== item.healthStatus;
            return (
              <Card key={item.provider} className="border-border/60 shadow-none">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <Plug className="h-4 w-4 text-primary" aria-hidden="true" />
                      {item.provider}
                    </span>
                    <StatusBadge status={item.healthStatus} />
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    24h failed webhooks: {item.recentWebhookFailures24h} · Last check{' '}
                    {item.lastCheckedAt ? formatDhakaDateTime(item.lastCheckedAt) : 'n/a'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <pre className="max-h-28 overflow-auto rounded-lg border border-border/50 bg-muted/40 p-2 font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(item.configJson, null, 2)}
                  </pre>

                  <div className="flex items-center gap-2">
                    <NativeSelect
                      aria-label={`Health status for ${item.provider}`}
                      value={selectedStatus}
                      onChange={(e) =>
                        setStatusEdits((prev) => ({
                          ...prev,
                          [item.provider]: e.target.value as ProviderHealthStatus,
                        }))
                      }
                      className="flex-1"
                    >
                      {HEALTH_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </NativeSelect>
                    <Button
                      size="sm"
                      disabled={!changed || isUpdating}
                      onClick={() => void handleSave(item)}
                    >
                      Update
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </StateBoundary>
    </div>
  );
}
