'use client';

import { useState } from 'react';
import type { ClientApprovalDto } from '@operix/contracts';
import { CheckCheck, CheckCircle2, Clock, XCircle } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  DataTable,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  PageHeader,
  SelectField,
  StatCard,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useDecidePortalApprovalMutation,
  useGetPortalApprovalsQuery,
  useGetPortalApprovalsSummaryQuery,
} from '../api/clients.api';

function formatSnapshotSummary(snapshot: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof snapshot.orderNumber === 'string') parts.push(`Order ${snapshot.orderNumber}`);
  if (typeof snapshot.returnNumber === 'string') parts.push(`Return ${snapshot.returnNumber}`);
  if (typeof snapshot.amountBdt === 'string' || typeof snapshot.amountBdt === 'number') {
    parts.push(`৳${String(snapshot.amountBdt)}`);
  }
  if (typeof snapshot.reason === 'string') parts.push(snapshot.reason);
  if (typeof snapshot.summary === 'string') parts.push(snapshot.summary);
  if (parts.length > 0) return parts.join(' · ');
  const keys = Object.keys(snapshot);
  return keys.length > 0 ? keys.slice(0, 3).map((k) => `${k}: ${String(snapshot[k])}`).join(', ') : '—';
}

export function PortalApprovalsView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const [selected, setSelected] = useState<ClientApprovalDto | null>(null);
  const [reason, setReason] = useState('');
  const [decisionErr, setDecisionErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const summaryQuery = useGetPortalApprovalsSummaryQuery(
    { tenantId },
    { skip: !tenantId },
  );
  const listQuery = useGetPortalApprovalsQuery(
    {
      tenantId,
      page,
      limit: 20,
      status: statusFilter === 'ALL' ? undefined : (statusFilter as never),
      approvalType: typeFilter === 'ALL' ? undefined : (typeFilter as never),
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !tenantId },
  );
  const [decideApproval, { isLoading: isDeciding }] = useDecidePortalApprovalMutation();

  const summary = summaryQuery.data?.data;
  const rows = listQuery.data?.data ?? [];
  const pagination = listQuery.data?.meta?.pagination;
  const parsedErr = parseRtkError(listQuery.error);

  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selected || !tenantId) return;
    setDecisionErr(null);
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setDecisionErr('Please provide a clear decision reason (at least 3 characters).');
      return;
    }
    try {
      const res = await decideApproval({
        tenantId,
        approvalId: selected.id,
        body: { decision, reason: trimmed },
      }).unwrap();
      setNotice(
        `Approval marked ${res.data.approval.status}${
          res.data.downstreamEntityStatus ? ` (${res.data.downstreamEntityType}: ${res.data.downstreamEntityStatus})` : ''
        }.`,
      );
      setSelected(null);
      setReason('');
    } catch (err) {
      const parsed = parseRtkError(err);
      setDecisionErr(parsed?.message ?? 'Failed to record approval decision.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Seller Approvals Queue"
        description="Approve or reject high-value order cancellations, refund executions, return decisions, and AI settings."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Pending Decisions"
          value={summary?.pendingCount ?? 0}
          icon={<Clock className="h-4 w-4 text-amber-600" aria-hidden="true" />}
        />
        <StatCard
          label="Approved"
          value={summary?.approvedCount ?? 0}
          icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />}
        />
        <StatCard
          label="Rejected"
          value={summary?.rejectedCount ?? 0}
          icon={<XCircle className="h-4 w-4 text-rose-600" aria-hidden="true" />}
        />
      </div>

      {notice ? (
        <div className="rounded-xl border-0 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <div className="w-52 space-y-1">
            <Label htmlFor="approval-search" className="text-[11px]">
              Search
            </Label>
            <Input
              id="approval-search"
              placeholder="Search order, reason..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="approval-status-filter" className="text-[11px]">
              Status
            </Label>
            <SelectField
              id="approval-status-filter"
              size="sm"
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Statuses' },
                { value: 'PENDING', label: 'Pending' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'REJECTED', label: 'Rejected' },
                { value: 'EXPIRED', label: 'Expired' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
          </div>
          <div className="w-52 space-y-1">
            <Label htmlFor="approval-type-filter" className="text-[11px]">
              Approval Type
            </Label>
            <SelectField
              id="approval-type-filter"
              size="sm"
              value={typeFilter}
              onValueChange={(v) => {
                setTypeFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Types' },
                { value: 'HIGH_VALUE_CANCEL', label: 'High-Value Cancellation' },
                { value: 'RETURN_REVIEW', label: 'Return Review' },
                { value: 'REFUND_EXECUTION', label: 'Refund Execution' },
                { value: 'AI_ENABLE', label: 'AI Enablement' },
                { value: 'POLICY_CHANGE', label: 'Policy Change' },
              ]}
            />
          </div>
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={listQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void listQuery.refetch()}
        isEmpty={rows.length === 0}
        emptyTitle="No approval requests found"
        emptyDescription="When Operix operations staff request approval above your thresholds, items appear here."
      >
        <DataTable
          data={rows}
          getRowKey={(row) => row.id}
          sorting={sorting}
          pagination={
            pagination && pagination.type === 'offset'
              ? {
                  page: pagination.page,
                  totalPages: pagination.totalPages,
                  total: pagination.total,
                  onPageChange: setPage,
                }
              : null
          }
          columns={[
            {
              key: 'approvalType',
              header: 'Type',
              sortable: true,
              sortKey: 'approvalType',
              render: (row) => (
                <div>
                  <p className="font-medium text-foreground">{row.approvalType.replaceAll('_', ' ')}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {row.entityType} · {row.entityId.slice(0, 8)}
                  </p>
                </div>
              ),
            },
            {
              key: 'snapshot',
              header: 'Details',
              render: (row) => (
                <span className="text-xs text-muted-foreground">
                  {formatSnapshotSummary(row.payloadSnapshot)}
                </span>
              ),
            },
            {
              key: 'createdAt',
              header: 'Requested',
              sortable: true,
              sortKey: 'createdAt',
              render: (row) => (
                <div className="text-xs">
                  <p className="text-foreground">{row.requestedByName ?? 'Operations Staff'}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatDhakaDateTime(row.createdAt)}
                  </p>
                </div>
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
              key: 'actions',
              header: 'Decision',
              className: 'text-right',
              render: (row) =>
                row.status === 'PENDING' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelected(row);
                      setReason('');
                      setDecisionErr(null);
                    }}
                  >
                    <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Decide</span>
                  </Button>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    {row.decisionReason ? `"${row.decisionReason}"` : 'Processed'}
                  </span>
                ),
            },
          ]}
        />
      </StateBoundary>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Decide {selected?.approvalType.replaceAll('_', ' ') ?? 'Approval'}
            </DialogTitle>
          </DialogHeader>
          {selected ? (
            <div className="space-y-3 text-xs">
              <div className="space-y-1 rounded-xl border-0 bg-muted/45 p-3">
                <p className="font-medium text-foreground">
                  {formatSnapshotSummary(selected.payloadSnapshot)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Requested by {selected.requestedByName ?? 'Operations Staff'} on{' '}
                  {formatDhakaDateTime(selected.createdAt)}
                </p>
                {selected.expiresAt ? (
                  <p className="text-[11px] text-amber-700">
                    Expires: {formatDhakaDateTime(selected.expiresAt)}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="approval-decision-reason">Decision Reason (Required)</Label>
                <Textarea
                  id="approval-decision-reason"
                  rows={3}
                  placeholder="Provide reason recorded in immutable audit trail..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>

              {decisionErr ? (
                <p className="text-xs font-medium text-destructive">{decisionErr}</p>
              ) : null}
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              variant="destructive"
              size="sm"
              disabled={isDeciding}
              onClick={() => void handleDecision('REJECTED')}
            >
              {isDeciding ? 'Saving...' : 'Reject Request'}
            </Button>
            <Button
              size="sm"
              disabled={isDeciding}
              onClick={() => void handleDecision('APPROVED')}
            >
              {isDeciding ? 'Saving...' : 'Approve & Execute'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
