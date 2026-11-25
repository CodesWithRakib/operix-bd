'use client';

import { useState } from 'react';
import { Eye, RefreshCw, Webhook } from 'lucide-react';
import type { WebhookEventDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetPlatformWebhooksQuery } from '../api/channels.api';

export function WebhookInspectorView() {
  const [page, setPage] = useState(1);
  const [providerFilter, setProviderFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedEvent, setSelectedEvent] = useState<WebhookEventDto | null>(null);

  const query = useGetPlatformWebhooksQuery({
    page,
    limit: 25,
    provider: providerFilter || undefined,
    status: statusFilter || undefined,
  });

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const pagination = query.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Platform Webhook Inspector"
        description="Sanitized webhook ingestion logs, deduplication state, and HMAC signature telemetry."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by provider"
              value={providerFilter}
              onChange={(e) => {
                setProviderFilter(e.target.value);
                setPage(1);
              }}
              className="h-8.5 rounded-lg border border-border/60 bg-card px-2.5 text-xs text-foreground"
            >
              <option value="">All Providers</option>
              <option value="META_MESSENGER">META_MESSENGER</option>
              <option value="META_INSTAGRAM">META_INSTAGRAM</option>
              <option value="WHATSAPP_CLOUD">WHATSAPP_CLOUD</option>
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-8.5 rounded-lg border border-border/60 bg-card px-2.5 text-xs text-foreground"
            >
              <option value="">All Statuses</option>
              <option value="QUEUED">QUEUED</option>
              <option value="PROCESSED">PROCESSED</option>
              <option value="FAILED">FAILED</option>
              <option value="IGNORED_DUPLICATE">IGNORED_DUPLICATE</option>
            </select>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        onRetry={() => void query.refetch()}
        isEmpty={!query.isLoading && !parsedErr && items.length === 0}
        emptyTitle="No webhook events recorded yet"
        emptyDescription="Verified inbound events from Messenger, Instagram, and WhatsApp Cloud appear here."
      >
        <Card>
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
                  <TableHead className="text-right">Payload</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((evt) => (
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
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedEvent(evt)}
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>Inspect</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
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
          <pre className="max-h-96 overflow-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-[11px] text-foreground">
            {JSON.stringify(selectedEvent?.payloadSanitized ?? {}, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
