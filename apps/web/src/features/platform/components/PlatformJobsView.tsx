'use client';

import { useState } from 'react';
import { PLATFORM_ACTION_REASON_MIN_LENGTH } from '@operix/config';
import type { JobFailureDto, JobFailureStatus } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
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
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
import { Eye, RefreshCw, RotateCcw } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import {
  useGetJobFailuresQuery,
  useGetQueueDepthsQuery,
  useRetryJobFailureMutation,
} from '../api/platform.api';

const STATUS_ALL = 'ALL' as const;

export function PlatformJobsView() {
  const [queueFilter, setQueueFilter] = useState<string>(STATUS_ALL);
  const [statusFilter, setStatusFilter] = useState<string>(STATUS_ALL);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const [inspectTarget, setInspectTarget] = useState<JobFailureDto | null>(null);
  const [retryTarget, setRetryTarget] = useState<JobFailureDto | null>(null);
  const [actionBanner, setActionBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const queuesQuery = useGetQueueDepthsQuery(undefined, { pollingInterval: 30_000 });
  const failuresQuery = useGetJobFailuresQuery({
    page,
    limit: 20,
    queueName: queueFilter === STATUS_ALL ? undefined : queueFilter,
    status: statusFilter === STATUS_ALL ? undefined : (statusFilter as JobFailureStatus),
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const [retryJobFailure, { isLoading: isRetrying }] = useRetryJobFailureMutation();

  const queues = queuesQuery.data?.data ?? [];
  const failures = failuresQuery.data?.data ?? [];
  const meta = failuresQuery.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;
  const parsedErr = parseRtkError(failuresQuery.error);

  const handleConfirmRetry = async (reason: string) => {
    if (!retryTarget) return;
    setActionBanner(null);
    try {
      const res = await retryJobFailure({
        failureId: retryTarget.id,
        body: { reason },
      }).unwrap();
      setActionBanner({
        tone: 'ok',
        text:
          res.data.status === 'RESOLVED'
            ? `Job ${retryTarget.jobId} was already completed on downstream provider/invoice state and marked RESOLVED cleanly without duplicate execution.`
            : `Job ${retryTarget.jobId} queued for retry cleanly and logged to immutable audit trail.`,
      });
      setRetryTarget(null);
    } catch (err) {
      setActionBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to retry dead-lettered job.',
      });
    }
  };

  const columns: DataTableColumn<JobFailureDto>[] = [
    {
      key: 'queueName',
      header: 'Queue & Job',
      sortable: true,
      sortKey: 'queueName',
      render: (row) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <Badge tone="info">{row.queueName}</Badge>
            <span className="font-mono text-[11px] font-medium text-foreground">
              {row.jobName}
            </span>
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">ID: {row.jobId}</p>
        </div>
      ),
    },
    {
      key: 'tenant',
      header: 'Tenant',
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {row.tenantName ?? (row.tenantId ? row.tenantId.slice(0, 8) : 'Global / Platform')}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Failure Details',
      sortable: true,
      sortKey: 'createdAt',
      render: (row) => (
        <div className="max-w-72 space-y-0.5">
          <p className="truncate text-xs text-rose-700 dark:text-rose-300" title={row.errorMessage}>
            {row.errorMessage}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Attempts: {row.attemptsMade} · {formatDhakaDateTime(row.createdAt)}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => (
        <div className="space-y-0.5">
          <StatusBadge status={row.status} />
          {row.retriedByName ? (
            <p className="text-[11px] text-muted-foreground">By {row.retriedByName}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setInspectTarget(row)}>
            <Eye className="h-3 w-3" aria-hidden="true" />
            <span>Payload</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={row.status === 'RESOLVED'}
            onClick={() => setRetryTarget(row)}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="BullMQ Queues & Dead-Letter Console"
        description="Monitor queue backlogs and safely recover failed background jobs with mandatory operator audit reason and duplicate-execution protection."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void queuesQuery.refetch();
              void failuresQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      {actionBanner ? (
        <div
          role="status"
          className={
            actionBanner.tone === 'ok'
              ? 'rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
          }
        >
          {actionBanner.text}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Live BullMQ Queue Depths</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Queue</TableHead>
                <TableHead className="text-right">Waiting</TableHead>
                <TableHead className="text-right">Active</TableHead>
                <TableHead className="text-right">Delayed</TableHead>
                <TableHead className="text-right">Failed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queues.map((q) => (
                <TableRow key={q.queueName}>
                  <TableCell className="font-mono text-xs font-medium">{q.queueName}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{q.waiting}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{q.active}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{q.delayed}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    <Badge tone={q.failed > 0 ? 'warning' : 'neutral'}>{q.failed}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search failed jobs"
          placeholder="Search job ID, name, or error..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="w-64"
        />
        <SelectField
          aria-label="Filter by queue"
          className="w-44"
          value={queueFilter}
          onValueChange={(v) => {
            setQueueFilter(v);
            setPage(1);
          }}
          options={[
            { value: STATUS_ALL, label: 'All Queues' },
            ...queues.map((q) => ({ value: q.queueName, label: q.queueName })),
          ]}
        />
        <SelectField
          aria-label="Filter by failure status"
          className="w-44"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={[
            { value: STATUS_ALL, label: 'All Statuses' },
            { value: 'DEAD_LETTERED', label: 'DEAD_LETTERED' },
            { value: 'RETRIED', label: 'RETRIED' },
            { value: 'RESOLVED', label: 'RESOLVED' },
          ]}
        />
      </div>

      <DataTable
        data={failures}
        columns={columns}
        getRowKey={(r) => r.id}
        sorting={sorting}
        isLoading={failuresQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void failuresQuery.refetch()}
        emptyTitle="Zero failed background jobs"
        emptyDescription="All terminal BullMQ failures matching current filters have been recovered or none exist."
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
        open={Boolean(inspectTarget)}
        onOpenChange={(open) => {
          if (!open) setInspectTarget(null);
        }}
      >
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle>Sanitized Job Failure Payload</SheetTitle>
            <SheetDescription className="font-mono text-[11px]">
              {inspectTarget?.queueName} · {inspectTarget?.jobId}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3 text-xs">
            <div className="rounded-xl bg-rose-50/80 p-3 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
              {inspectTarget?.errorMessage}
            </div>
            {inspectTarget?.retryReason ? (
              <p className="text-[11px] text-muted-foreground">
                Last retry reason: <strong>{inspectTarget.retryReason}</strong>
              </p>
            ) : null}
            <pre className="overflow-auto whitespace-pre-wrap break-all rounded-xl bg-muted/45 p-3 font-mono text-[11px]">
              {JSON.stringify(inspectTarget?.payloadSanitized ?? {}, null, 2)}
            </pre>
          </SheetBody>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(retryTarget)}
        onOpenChange={(open) => {
          if (!open) setRetryTarget(null);
        }}
        title="Confirm Safe DLQ Job Retry"
        description={`Retry ${retryTarget?.queueName ?? ''} (${retryTarget?.jobId ?? ''}). Courier bookings and billing invoices check downstream reconciliation state automatically before re-enqueuing.`}
        confirmLabel="Confirm & Retry Job"
        requireReason={true}
        reasonMinLength={PLATFORM_ACTION_REASON_MIN_LENGTH}
        reasonLabel={`Operator Reason (min ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters, audited)`}
        reasonPlaceholder="e.g. Verified courier store outage resolved; safe to reconcile & retry"
        isSubmitting={isRetrying}
        onConfirm={handleConfirmRetry}
      />
    </div>
  );
}
