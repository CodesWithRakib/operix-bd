'use client';

import { useState } from 'react';
import { PLATFORM_ACTION_REASON_MIN_LENGTH } from '@operix/config';
import type { WebhookEventDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PageHeader,
  SelectField,
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
import { Eye, RefreshCw, RotateCcw, Webhook } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetAdminWebhooksQuery, useReplayAdminWebhookMutation } from '../../platform/api/platform.api';

const FILTER_ALL = 'ALL' as const;

export function WebhookInspectorView() {
  const [page, setPage] = useState(1);
  const [providerFilter, setProviderFilter] = useState<string>(FILTER_ALL);
  const [statusFilter, setStatusFilter] = useState<string>(FILTER_ALL);
  const [selectedEvent, setSelectedEvent] = useState<WebhookEventDto | null>(null);
  const [replayTarget, setReplayTarget] = useState<WebhookEventDto | null>(null);
  const [actionBanner, setActionBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const query = useGetAdminWebhooksQuery({
    page,
    limit: 25,
    provider: providerFilter === FILTER_ALL ? undefined : providerFilter,
    status: statusFilter === FILTER_ALL ? undefined : statusFilter,
  });
  const [replayWebhook, { isLoading: isReplaying }] = useReplayAdminWebhookMutation();

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const pagination = query.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;

  const handleConfirmReplay = async (reason: string) => {
    if (!replayTarget) return;
    setActionBanner(null);
    try {
      await replayWebhook({ eventId: replayTarget.id, body: { reason } }).unwrap();
      setActionBanner({
        tone: 'ok',
        text: `Webhook event ${replayTarget.externalEventId} re-queued idempotently for processing.`,
      });
      setReplayTarget(null);
    } catch (err) {
      setActionBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to replay webhook event.',
      });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Platform Webhook Inspector"
        description="Inspect sanitized webhook ingestion payloads across all tenants and safely replay verified failed deliveries."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              aria-label="Filter by provider"
              size="sm"
              className="w-44"
              value={providerFilter}
              onValueChange={(v) => {
                setProviderFilter(v);
                setPage(1);
              }}
              options={[
                { value: FILTER_ALL, label: 'All Providers' },
                { value: 'META_MESSENGER', label: 'META_MESSENGER' },
                { value: 'META_INSTAGRAM', label: 'META_INSTAGRAM' },
                { value: 'WHATSAPP_CLOUD', label: 'WHATSAPP_CLOUD' },
                { value: 'STEADFAST', label: 'STEADFAST' },
                { value: 'PATHAO', label: 'PATHAO' },
                { value: 'REDX', label: 'REDX' },
                { value: 'PAPERFLY', label: 'PAPERFLY' },
                { value: 'SSLCOMMERZ', label: 'SSLCOMMERZ' },
              ]}
            />
            <SelectField
              aria-label="Filter by status"
              size="sm"
              className="w-40"
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: FILTER_ALL, label: 'All Statuses' },
                { value: 'QUEUED', label: 'QUEUED' },
                { value: 'PROCESSED', label: 'PROCESSED' },
                { value: 'FAILED', label: 'FAILED' },
                { value: 'IGNORED_DUPLICATE', label: 'IGNORED_DUPLICATE' },
              ]}
            />
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      {actionBanner ? (
        <div
          role="status"
          className={
            actionBanner.tone === 'ok'
              ? 'rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
          }
        >
          {actionBanner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={!query.isLoading && !parsedErr && items.length === 0}
        emptyTitle="No webhook events recorded yet"
        emptyDescription="Inbound verified events from Meta, couriers, and SSLCommerz appear here."
      >
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Recent Webhook Deliveries ({offsetMeta?.total ?? items.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Provider</TableHead>
                  <TableHead>External Event ID</TableHead>
                  <TableHead>Signature</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Received At</TableHead>
                  <TableHead>Error</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((evt) => {
                  const canReplay = evt.signatureValid && evt.status !== 'PROCESSED';
                  return (
                    <TableRow key={evt.id}>
                      <TableCell className="font-medium text-foreground">{evt.provider}</TableCell>
                      <TableCell className="max-w-52 truncate font-mono text-[11px] text-muted-foreground">
                        {evt.externalEventId}
                      </TableCell>
                      <TableCell>
                        <Badge tone={evt.signatureValid ? 'success' : 'danger'}>
                          {evt.signatureValid ? 'HMAC Valid' : 'Invalid'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={evt.status} />
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground tabular-nums">
                        {formatDhakaDateTime(evt.receivedAt)}
                      </TableCell>
                      <TableCell className="max-w-48 truncate text-[11px] text-rose-600">
                        {evt.errorMessage ?? '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedEvent(evt)}
                          >
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            <span>Inspect</span>
                          </Button>
                          <Button
                            variant="default"
                            size="sm"
                            disabled={!canReplay}
                            title={
                              !evt.signatureValid
                                ? 'Cannot replay events with invalid signatures'
                                : evt.status === 'PROCESSED'
                                  ? 'Already processed'
                                  : 'Replay verified webhook event'
                            }
                            onClick={() => setReplayTarget(evt)}
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            <span>Replay</span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {offsetMeta && offsetMeta.totalPages > 1 ? (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Page {offsetMeta.page} of {offsetMeta.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= offsetMeta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </StateBoundary>

      <Dialog
        open={Boolean(selectedEvent)}
        onOpenChange={(open) => {
          if (!open) setSelectedEvent(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Sanitized Webhook Payload</DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              {selectedEvent?.provider} · {selectedEvent?.externalEventId}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-96 overflow-auto rounded-xl bg-muted/45 p-3 font-mono text-[11px] text-foreground">
            {JSON.stringify(selectedEvent?.payloadSanitized ?? {}, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(replayTarget)}
        onOpenChange={(open) => {
          if (!open) setReplayTarget(null);
        }}
        title="Confirm Verified Webhook Replay"
        description={`Replay ${replayTarget?.provider ?? ''} event ${replayTarget?.externalEventId ?? ''} through idempotent webhook-ingestion worker.`}
        confirmLabel="Queue Webhook Replay"
        requireReason={true}
        reasonMinLength={PLATFORM_ACTION_REASON_MIN_LENGTH}
        reasonLabel={`Operator Reason (min ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters, audited)`}
        reasonPlaceholder="e.g. Deploy Steadfast parser fix #412; replay verified payload"
        isSubmitting={isReplaying}
        onConfirm={handleConfirmReplay}
      />
    </div>
  );
}
