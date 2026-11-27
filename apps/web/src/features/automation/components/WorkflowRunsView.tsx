'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { AutomationRunStatus, PermissionKey } from '@operix/contracts';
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
  ToggleGroup,
  ToggleGroupItem,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useGetWorkflowRunDetailQuery,
  useGetWorkflowRunsQuery,
  useRetryWorkflowRunMutation,
} from '../api/automation.api';

export function WorkflowRunsView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  if (!activeTenantId && me?.tenants[0]?.id) {
    dispatch(setActiveTenantId(me.tenants[0].id));
  }

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canRetry = permSet.has('automation.runs.retry');

  const [statusFilter, setStatusFilter] = useState<'ALL' | AutomationRunStatus>('ALL');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'startedAt',
      initialSortOrder: 'desc',
    });

  const runsQuery = useGetWorkflowRunsQuery(
    {
      tenantId: resolvedTenantId,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      page,
      limit: 25,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !resolvedTenantId },
  );

  const runDetailQuery = useGetWorkflowRunDetailQuery(
    { runId: selectedRunId ?? '', tenantId: resolvedTenantId },
    { skip: !selectedRunId || !resolvedTenantId },
  );

  const [retryRun, retryState] = useRetryWorkflowRunMutation();
  const runs = runsQuery.data?.data ?? [];
  const pagination = runsQuery.data?.meta?.pagination;
  const selectedDetail = runDetailQuery.data?.data;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Automation Runs & DLQ Inspector"
        description="Step-level execution audit trail, depth guardrails, and failed-step recovery."
        actions={
          <Link href="/app/automation/workflows">
            <Button size="sm" variant="outline">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Workflows</span>
            </Button>
          </Link>
        }
      />

      {banner ? (
        <div
          className={`rounded-xl px-3 py-2 text-xs ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          type="single"
          aria-label="Filter automation runs"
          value={statusFilter}
          onValueChange={(v) => {
            if (v) {
              setStatusFilter(v as 'ALL' | AutomationRunStatus);
              setPage(1);
            }
          }}
        >
          {(['ALL', 'SUCCEEDED', 'DEAD_LETTERED', 'FAILED'] as const).map((tab) => (
            <ToggleGroupItem key={tab} value={tab}>
              {tab === 'ALL' ? 'All Runs' : tab.replace('_', ' ')}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Search workflow runs"
            placeholder="Search workflow, error..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-52 text-xs"
          />
          <SelectField
            aria-label="Sort workflow runs"
            size="sm"
            className="w-40"
            value={`${sortBy ?? 'startedAt'}:${sortOrder}`}
            onValueChange={(val) => {
              const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
              sorting.onSortChange(nextField, nextOrder);
            }}
            options={[
              { value: 'startedAt:desc', label: 'Newest First' },
              { value: 'startedAt:asc', label: 'Oldest First' },
              { value: 'status:asc', label: 'Status (A-Z)' },
            ]}
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <StateBoundary
          isLoading={runsQuery.isLoading}
          isForbidden={parseRtkError(runsQuery.error)?.code === 'PERMISSION_DENIED'}
          errorMessage={
            runsQuery.isError
              ? (parseRtkError(runsQuery.error)?.message ?? 'Failed loading automation runs.')
              : null
          }
        >
          <div className="space-y-2">
            {runs.length === 0 ? (
              <Card>
                <CardContent className="p-8 text-center text-xs text-muted-foreground">
                  No automation runs found matching this filter.
                </CardContent>
              </Card>
            ) : (
              runs.map((run) => (
                <Card key={run.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {run.workflowName ?? 'Workflow'} v{run.versionNumber}
                        </span>
                        <StatusBadge status={run.status} />
                        <Badge tone="neutral">depth {run.depth}/5</Badge>
                      </div>
                      {run.errorMessage ? (
                        <p className="text-[11px] text-rose-700">{run.errorMessage}</p>
                      ) : null}
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(run.startedAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {canRetry &&
                      (run.status === 'FAILED' || run.status === 'DEAD_LETTERED') ? (
                        <Button
                          size="sm"
                          disabled={retryState.isLoading}
                          onClick={async () => {
                            setBanner(null);
                            try {
                              await retryRun({
                                runId: run.id,
                                tenantId: resolvedTenantId,
                                body: { reason: 'Retried from Automation DLQ console' },
                              }).unwrap();
                              setSelectedRunId(run.id);
                              setBanner({ tone: 'ok', text: 'Run retried and succeeded.' });
                            } catch (err) {
                              setBanner({
                                tone: 'err',
                                text: parseRtkError(err)?.message ?? 'Retry failed.',
                              });
                            }
                          }}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retry Run</span>
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        Steps
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
            {pagination && pagination.type === 'offset' ? (
              <PaginationBar
                standalone
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                onPageChange={setPage}
              />
            ) : null}
          </div>
        </StateBoundary>

        <Card>
          <CardContent className="space-y-2.5 p-3.5 text-xs">
            <h3 className="font-semibold text-foreground">Run Step Timeline</h3>
            {!selectedRunId ? (
              <p className="text-[11px] text-muted-foreground">
                Select any run to inspect action steps and failure diagnostics.
              </p>
            ) : runDetailQuery.isLoading ? (
              <p className="text-[11px] text-muted-foreground">Loading steps...</p>
            ) : selectedDetail ? (
              <div className="space-y-2">
                {selectedDetail.steps.map((step) => (
                  <div
                    key={step.id}
                    className="space-y-1 rounded-xl bg-muted/45 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold">
                        #{step.stepIndex + 1} · {step.actionType}
                      </span>
                      <StatusBadge status={step.status} />
                    </div>
                    {step.errorMessage ? (
                      <p className="text-[11px] text-rose-700">{step.errorMessage}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
