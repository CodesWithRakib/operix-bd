'use client';

import { useState } from 'react';
import { PLATFORM_ACTION_REASON_MIN_LENGTH } from '@operix/config';
import type { BackupRecordDto, BackupStatus, BackupType } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  type DataTableColumn,
  FormField,
  Input,
  PageHeader,
  SelectField,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { Database, RefreshCw } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetBackupsQuery, useLogRestoreDrillMutation } from '../api/platform.api';

const FILTER_ALL = 'ALL' as const;

export function PlatformBackupsView() {
  const [backupType, setBackupType] = useState<string>(FILTER_ALL);
  const [statusFilter, setStatusFilter] = useState<string>(FILTER_ALL);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'executedAt',
      initialSortOrder: 'desc',
    });

  const [drillStatus, setDrillStatus] = useState<BackupStatus>('VERIFIED');
  const [rpoMinutes, setRpoMinutes] = useState('5');
  const [rtoMinutes, setRtoMinutes] = useState('35');
  const [notes, setNotes] = useState('');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const query = useGetBackupsQuery({
    page,
    limit: 20,
    backupType: backupType === FILTER_ALL ? undefined : (backupType as BackupType),
    status: statusFilter === FILTER_ALL ? undefined : (statusFilter as BackupStatus),
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const [logDrill, { isLoading: isSubmitting }] = useLogRestoreDrillMutation();

  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;
  const parsedErr = parseRtkError(query.error);

  const notesValid = notes.trim().length >= PLATFORM_ACTION_REASON_MIN_LENGTH;

  const handleLogDrill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notesValid) return;
    setBanner(null);
    try {
      await logDrill({
        status: drillStatus,
        rpoMinutes: Number(rpoMinutes) || 0,
        rtoMinutes: Number(rtoMinutes) || 0,
        notes: notes.trim(),
      }).unwrap();
      setNotes('');
      setBanner({
        tone: 'ok',
        text: 'Append-only PostgreSQL restore drill record saved and audited cleanly.',
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to record restore drill.',
      });
    }
  };

  const columns: DataTableColumn<BackupRecordDto>[] = [
    {
      key: 'backupType',
      header: 'Type',
      sortable: true,
      sortKey: 'backupType',
      render: (row) => (
        <Badge tone={row.backupType === 'RESTORE_DRILL' ? 'info' : 'neutral'}>
          {row.backupType}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'metrics',
      header: 'RPO / RTO',
      sortable: true,
      sortKey: 'rpoMinutes',
      render: (row) => (
        <span className="text-xs text-foreground tabular-nums">
          RPO: {row.rpoMinutes !== null ? `${row.rpoMinutes}m` : '—'} · RTO:{' '}
          {row.rtoMinutes !== null ? `${row.rtoMinutes}m` : '—'}
        </span>
      ),
    },
    {
      key: 'verifiedBy',
      header: 'Verified By',
      render: (row) => (
        <span className="text-xs text-muted-foreground">{row.verifiedByName ?? 'Automated PITR'}</span>
      ),
    },
    {
      key: 'notes',
      header: 'Verification Notes',
      render: (row) => (
        <p className="max-w-72 truncate text-xs text-muted-foreground" title={row.notes ?? ''}>
          {row.notes ?? '—'}
        </p>
      ),
    },
    {
      key: 'executedAt',
      header: 'Executed At',
      sortable: true,
      sortKey: 'executedAt',
      render: (row) => (
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {formatDhakaDateTime(row.executedAt)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Backups & Verified Restore Drills"
        description="Append-only evidence ledger (UPDATE and DELETE revoked at SQL role level) tracking automated PostgreSQL PITR snapshots and quarterly restore drills."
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
              ? 'rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
          }
        >
          {banner.text}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Database className="h-4 w-4 text-primary" aria-hidden="true" />
            Log Restore Drill Evidence (API-148)
          </CardTitle>
          <CardDescription className="text-xs">
            Record measured RPO/RTO and table checksum verification outcome. Records are immutable.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleLogDrill(e)} className="grid gap-3 md:grid-cols-3">
            <FormField label="Drill Outcome" htmlFor="drill-status">
              <SelectField
                id="drill-status"
                value={drillStatus}
                onValueChange={(v) => setDrillStatus(v as BackupStatus)}
                options={[
                  { value: 'VERIFIED', label: 'VERIFIED' },
                  { value: 'SUCCEEDED', label: 'SUCCEEDED' },
                  { value: 'FAILED', label: 'FAILED' },
                ]}
              />
            </FormField>

            <FormField label="Measured RPO (minutes)" htmlFor="drill-rpo">
              <Input
                id="drill-rpo"
                type="number"
                min={0}
                max={10080}
                value={rpoMinutes}
                onChange={(e) => setRpoMinutes(e.target.value)}
              />
            </FormField>

            <FormField label="Measured RTO (minutes)" htmlFor="drill-rto">
              <Input
                id="drill-rto"
                type="number"
                min={0}
                max={10080}
                value={rtoMinutes}
                onChange={(e) => setRtoMinutes(e.target.value)}
              />
            </FormField>

            <div className="md:col-span-3">
              <FormField
                label={`Verification Notes (min ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters)`}
                htmlFor="drill-notes"
              >
                <Textarea
                  id="drill-notes"
                  rows={2}
                  placeholder="e.g. Restored snapshot 2026-11-26 onto staging PostgreSQL 18, verified RLS policies and financial ledger checksums."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </FormField>
            </div>

            <div className="md:col-span-3 flex justify-end">
              <Button type="submit" size="sm" disabled={!notesValid || isSubmitting}>
                {isSubmitting ? 'Recording...' : 'Record Restore Drill'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search backup notes"
          placeholder="Search verification notes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-56 text-xs"
        />
        <SelectField
          size="sm"
          aria-label="Filter backups by type"
          className="w-44"
          value={backupType}
          onValueChange={(v) => {
            setBackupType(v);
            setPage(1);
          }}
          options={[
            { value: FILTER_ALL, label: 'All Types' },
            { value: 'AUTOMATED_PG', label: 'AUTOMATED_PG' },
            { value: 'RESTORE_DRILL', label: 'RESTORE_DRILL' },
          ]}
        />
        <SelectField
          size="sm"
          aria-label="Filter backups by status"
          className="w-40"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={[
            { value: FILTER_ALL, label: 'All Statuses' },
            { value: 'VERIFIED', label: 'VERIFIED' },
            { value: 'SUCCEEDED', label: 'SUCCEEDED' },
            { value: 'FAILED', label: 'FAILED' },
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
        emptyTitle="No backup or drill records found"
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
    </div>
  );
}
