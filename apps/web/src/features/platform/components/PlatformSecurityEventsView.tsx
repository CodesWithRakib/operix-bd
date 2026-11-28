'use client';

import { useState } from 'react';
import type { SecurityEventDto } from '@operix/contracts';
import {
  Badge,
  Button,
  DataTable,
  type DataTableColumn,
  Input,
  PageHeader,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@operix/ui';
import { Eye, RefreshCw } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetSecurityEventsQuery } from '../api/platform.api';

const FILTER_ALL = 'ALL' as const;

const SEVERITY_TONES: Record<string, 'neutral' | 'info' | 'warning' | 'danger'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  CRITICAL: 'danger',
};

export function PlatformSecurityEventsView() {
  const [severity, setSeverity] = useState<string>(FILTER_ALL);
  const [selected, setSelected] = useState<SecurityEventDto | null>(null);
  const {
    page,
    setPage,
    search: eventType,
    debouncedSearch: debouncedEventType,
    setSearch: setEventType,
    sortBy,
    sortOrder,
    sorting,
  } = useTableQueryState({
    initialSortBy: 'createdAt',
    initialSortOrder: 'desc',
  });

  const query = useGetSecurityEventsQuery({
    page,
    limit: 25,
    severity:
      severity === FILTER_ALL
        ? undefined
        : (severity as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'),
    eventType: debouncedEventType.trim() || undefined,
    sortBy,
    sortOrder,
  });

  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;
  const parsedErr = parseRtkError(query.error);

  const columns: DataTableColumn<SecurityEventDto>[] = [
    {
      key: 'severity',
      header: 'Severity',
      sortable: true,
      sortKey: 'severity',
      render: (row) => (
        <Badge tone={SEVERITY_TONES[row.severity] ?? 'neutral'}>{row.severity}</Badge>
      ),
    },
    {
      key: 'eventType',
      header: 'Event Type',
      sortable: true,
      sortKey: 'eventType',
      render: (row) => <span className="font-mono text-xs font-medium">{row.eventType}</span>,
    },
    {
      key: 'actor',
      header: 'User / Tenant',
      render: (row) => (
        <div className="space-y-0.5 text-xs">
          <p className="text-foreground">{row.userEmail ?? 'Anonymous / System'}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.tenantName ?? (row.tenantId ? row.tenantId.slice(0, 8) : 'Platform Scope')}
          </p>
        </div>
      ),
    },
    {
      key: 'ip',
      header: 'Source IP',
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">{row.ipAddress ?? '—'}</span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Timestamp',
      sortable: true,
      sortKey: 'createdAt',
      render: (row) => (
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {formatDhakaDateTime(row.createdAt)}
        </span>
      ),
    },
    {
      key: 'inspect',
      header: 'Details',
      className: 'text-right',
      render: (row) => (
        <Button variant="outline" size="sm" onClick={() => setSelected(row)}>
          <Eye className="h-3 w-3" aria-hidden="true" />
          <span>Inspect</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Platform Security Events"
        description="Global brute-force lockouts, invalid HMAC signatures, session revocations, and RBAC anomaly signals."
        actions={
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Filter by event type"
          placeholder="Event type (e.g. AUTH_LOCKOUT)"
          value={eventType}
          onChange={(e) => setEventType(e.target.value)}
          className="h-8 w-60 text-xs"
        />
        <SelectField
          size="sm"
          aria-label="Filter by severity"
          className="w-44"
          value={severity}
          onValueChange={(v) => {
            setSeverity(v);
            setPage(1);
          }}
          options={[
            { value: FILTER_ALL, label: 'All Severities' },
            { value: 'LOW', label: 'LOW' },
            { value: 'MEDIUM', label: 'MEDIUM' },
            { value: 'HIGH', label: 'HIGH' },
            { value: 'CRITICAL', label: 'CRITICAL' },
          ]}
        />
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
        sorting={sorting}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No security anomaly events recorded"
        emptyDescription="Lockouts, rejected webhooks, and anomalous sessions appear here automatically."
        pagination={
          offsetMeta
            ? {
                page: offsetMeta.page,
                totalPages: offsetMeta.totalPages,
                total: offsetMeta.total,
                onPageChange: setPage,
              }
            : null
        }
      />

      <Sheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle>Security Event Metadata</SheetTitle>
            <SheetDescription className="font-mono text-[11px]">
              {selected?.eventType} · {selected?.severity}
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <pre className="overflow-auto whitespace-pre-wrap break-all rounded-xl bg-muted/45 p-3 font-mono text-[11px]">
              {JSON.stringify(
                {
                  ipAddress: selected?.ipAddress,
                  userAgent: selected?.userAgent,
                  details: selected?.details ?? {},
                },
                null,
                2,
              )}
            </pre>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  );
}
