'use client';

import { useState } from 'react';
import { Clock, PhoneCall } from 'lucide-react';
import {
  formatBdtMinor,
  type PermissionKey,
  type VerificationTaskDto,
  type VerificationTaskStatus,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  PageHeader,
  PaginationBar,
  SelectField,
  StateBoundary,
  StatusBadge,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetAssignableAgentsQuery } from '../../inbox/api/inbox.api';
import { useGetVerificationTasksQuery } from '../api/verification.api';
import { CallWorkspacePanel } from './CallWorkspacePanel';

export function sortVerificationQueueDueFirst(
  tasks: readonly VerificationTaskDto[],
): VerificationTaskDto[] {
  return [...tasks].sort((a, b) => {
    if (a.isCallbackDue !== b.isCallbackDue) {
      return a.isCallbackDue ? -1 : 1;
    }
    const aCb = a.nextCallbackAt ? Date.parse(a.nextCallbackAt) : Number.POSITIVE_INFINITY;
    const bCb = b.nextCallbackAt ? Date.parse(b.nextCallbackAt) : Number.POSITIVE_INFINITY;
    if (aCb !== bCb) {
      return aCb - bCb;
    }
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
}

export function VerificationQueueView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canAssign = permSet.has('verification.tasks.assign');
  const canLogAttempt = permSet.has('verification.attempts.create');

  const [statusFilter, setStatusFilter] = useState<VerificationTaskStatus | ''>('');
  const [dueOnly, setDueOnly] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState();

  const tasksQuery = useGetVerificationTasksQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 25,
      status: statusFilter || undefined,
      dueOnly: dueOnly || undefined,
      search: debouncedSearch.trim() || undefined,
      sortBy: sortBy || undefined,
      sortOrder,
    },
    { skip: !resolvedTenantId },
  );

  const agentsQuery = useGetAssignableAgentsQuery(
    { tenantId: resolvedTenantId },
    { skip: !canAssign || !resolvedTenantId },
  );

  const items = tasksQuery.data?.data ?? [];
  const pagination = tasksQuery.data?.meta?.pagination;
  const selectedTask =
    items.find((t) => t.id === selectedTaskId) ?? items[0] ?? null;
  const parsedErr = parseRtkError(tasksQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="COD Verification Queue"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(me?.tenants.length ?? 0) > 0 ? (
              <SelectField
                aria-label="Filter verification tenant"
                size="sm"
                value={resolvedTenantId}
                onValueChange={(value) => {
                  dispatch(setActiveTenantId(value || null));
                  setSelectedTaskId(null);
                  setPage(1);
                }}
                options={(me?.tenants ?? []).map((t) => ({ value: t.id, label: t.name }))}
                className="w-48"
              />
            ) : null}

            <Input
              aria-label="Search verification queue"
              className="h-8 w-48 text-xs"
              placeholder="Search order # or customer..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelectedTaskId(null);
              }}
            />

            <SelectField
              aria-label="Filter verification status"
              size="sm"
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value as VerificationTaskStatus | '');
                setSelectedTaskId(null);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Queue States' },
                { value: 'PENDING', label: 'Pending' },
                { value: 'CALLBACK_SCHEDULED', label: 'Callback Scheduled' },
                { value: 'ESCALATED', label: 'Escalated' },
                { value: 'CONFIRMED', label: 'Confirmed' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
              className="w-44"
            />

            <SelectField
              aria-label="Sort verification queue"
              size="sm"
              value={sortBy ? `${sortBy}:${sortOrder}` : 'PRIORITY'}
              onValueChange={(val) => {
                if (val === 'PRIORITY') {
                  sorting.onSortChange('', 'desc');
                  return;
                }
                const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
                sorting.onSortChange(nextField, nextOrder);
              }}
              options={[
                { value: 'PRIORITY', label: 'Priority (Due First)' },
                { value: 'createdAt:desc', label: 'Newest First' },
                { value: 'createdAt:asc', label: 'Oldest First' },
                { value: 'nextCallbackAt:asc', label: 'Next Callback Soonest' },
                { value: 'attemptCount:desc', label: 'Most Attempts' },
              ]}
              className="w-44"
            />

            <Button
              type="button"
              size="sm"
              variant={dueOnly ? 'default' : 'outline'}
              onClick={() => {
                setDueOnly((v) => !v);
                setPage(1);
              }}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Due Callbacks Only</span>
            </Button>
          </div>
        }
      />

      <StateBoundary
        isLoading={tasksQuery.isLoading}
        isEmpty={!tasksQuery.isLoading && !parsedErr && items.length === 0}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void tasksQuery.refetch()}
        emptyTitle="All COD orders verified!"
        emptyDescription="No pending COD verification tasks match the active filters."
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="space-y-2 xl:col-span-5">
            {items.map((task) => {
              const isSelected = selectedTask?.id === task.id;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => setSelectedTaskId(task.id)}
                  className={cn(
                    'w-full cursor-pointer rounded-xl border bg-card p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/25 hover:bg-muted/35',
                    isSelected ? 'border-primary/60 bg-primary/5' : 'border-border/35',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {task.orderNumber}
                        </span>
                        {task.isCallbackDue ? (
                          <Badge tone="warning">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            <span>Due Callback</span>
                          </Badge>
                        ) : null}
                        {task.advisoryRiskFlags.length > 0 ? (
                          <Badge tone="info">{task.advisoryRiskFlags.length} note(s)</Badge>
                        ) : null}
                      </div>
                      <p className="truncate text-xs font-medium text-foreground">
                        {task.customerDisplayName}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {task.area}, {task.district} · Attempts {task.attemptCount}/{task.maxAttempts}
                      </p>
                    </div>
                    <div className="shrink-0 space-y-1 text-right">
                      <StatusBadge status={task.status} />
                      <p className="font-mono text-xs font-medium text-foreground">
                        {formatBdtMinor(task.codCollectibleMinor, 'en')}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
            {pagination && pagination.type === 'offset' ? (
              <PaginationBar
                standalone
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                onPageChange={(nextPage) => {
                  setPage(nextPage);
                  setSelectedTaskId(null);
                }}
              />
            ) : null}
          </div>

          <div className="xl:col-span-7">
            {selectedTask ? (
              <CallWorkspacePanel
                task={selectedTask}
                tenantId={resolvedTenantId}
                agents={agentsQuery.data?.data ?? []}
                canAssign={canAssign}
                canLogAttempt={canLogAttempt}
              />
            ) : (
              <Card>
                <CardContent className="flex flex-col items-center justify-center gap-2 p-8 text-center text-xs text-muted-foreground">
                  <PhoneCall className="h-5 w-5 text-primary/70" aria-hidden="true" />
                  <p>Select a COD order task to open the call workspace.</p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </StateBoundary>
    </div>
  );
}
