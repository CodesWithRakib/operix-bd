'use client';

import { useState } from 'react';
import { Check, Download, FileArchive, ShieldAlert, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DataRequestDto, DataRequestStatus, DataRequestType } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PaginationBar,
  SelectField,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useCreateDataRequestMutation,
  useDecideDataRequestMutation,
  useGetDataRequestsQuery,
  useLazyGetDataRequestDownloadQuery,
} from '../api/security.api';

function requestStatusTone(
  status: string,
): 'neutral' | 'success' | 'warning' | 'danger' | 'info' {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'APPROVED':
    case 'PROCESSING':
      return 'info';
    case 'REQUESTED':
      return 'warning';
    case 'REJECTED':
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export interface DataRequestsPanelProps {
  tenantId?: string;
  compactPortal?: boolean;
}

export function DataRequestsPanel({ tenantId, compactPortal = false }: DataRequestsPanelProps) {
  const tWs = useTranslations('workspace');
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canRequest = permSet.has('security.data_requests.request');
  const canApprove = permSet.has('security.data_requests.approve');

  const [statusFilter, setStatusFilter] = useState<'ALL' | DataRequestStatus>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | DataRequestType>('ALL');
  const [requestType, setRequestType] = useState<DataRequestType>('EXPORT');
  const [subjectCustomerId, setSubjectCustomerId] = useState('');
  const [reason, setReason] = useState('');
  const [decisionReason, setDecisionReason] = useState('Verified privacy compliance request');
  const [signedLink, setSignedLink] = useState<{ id: string; url: string; expiresAt: string } | null>(
    null,
  );
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const listQuery = useGetDataRequestsQuery(
    {
      tenantId,
      page,
      limit: compactPortal ? 10 : 25,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      requestType: compactPortal ? 'EXPORT' : typeFilter === 'ALL' ? undefined : typeFilter,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !canRequest },
  );
  const pagination = listQuery.data?.meta?.pagination;

  const [createRequest, { isLoading: isCreating }] = useCreateDataRequestMutation();
  const [decideRequest, { isLoading: isDeciding }] = useDecideDataRequestMutation();
  const [triggerDownload, { isFetching: isDownloading }] = useLazyGetDataRequestDownloadQuery();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedReason = reason.trim();
    const trimmedCustId = subjectCustomerId.trim();
    if (trimmedReason.length < 5) {
      setFeedback({ type: 'err', text: 'Please provide a reason of at least 5 characters.' });
      return;
    }
    if (requestType === 'DELETION' && !trimmedCustId) {
      setFeedback({
        type: 'err',
        text: 'Customer deletion requests require a target customer UUID.',
      });
      return;
    }
    try {
      await createRequest({
        tenantId,
        body: {
          requestType: compactPortal ? 'EXPORT' : requestType,
          subjectCustomerId: trimmedCustId ? trimmedCustId : null,
          reason: trimmedReason,
        },
      }).unwrap();
      setReason('');
      setSubjectCustomerId('');
      setFeedback({
        type: 'ok',
        text: 'Privacy request submitted. Peer approval is required before execution.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to create privacy data request.',
      });
    }
  };

  const handleDecide = async (row: DataRequestDto, decision: 'APPROVED' | 'REJECTED') => {
    setFeedback(null);
    const note = decisionReason.trim();
    if (note.length < 5) {
      setFeedback({
        type: 'err',
        text: 'Decision note must be at least 5 characters.',
      });
      return;
    }
    try {
      await decideRequest({
        id: row.id,
        tenantId,
        body: { decision, reason: note },
      }).unwrap();
      setFeedback({
        type: 'ok',
        text:
          decision === 'APPROVED'
            ? 'Request approved and queued for asynchronous privacy worker execution.'
            : 'Request rejected and recorded in audit trail.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Failed to record decision.',
      });
    }
  };

  const handleDownload = async (rowId: string) => {
    setFeedback(null);
    try {
      const res = await triggerDownload({ id: rowId, tenantId }).unwrap();
      setSignedLink({
        id: rowId,
        url: res.data.downloadUrl,
        expiresAt: res.data.expiresAt,
      });
      if (typeof window !== 'undefined') {
        window.open(res.data.downloadUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to generate signed export link.',
      });
    }
  };

  if (!canRequest) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <span>Requires `security.data_requests.request` permission to manage privacy requests.</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileArchive className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{compactPortal ? tWs('portalExportTitle') : tWs('privacyRequestsTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {feedback ? (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50/80 text-emerald-800'
                  : 'bg-rose-50/80 text-rose-700'
              }`}
            >
              {feedback.text}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-12 md:items-end">
            {!compactPortal ? (
              <div className="space-y-1 md:col-span-3">
                <Label htmlFor="privacy-request-type">Request Type</Label>
                <SelectField
                  id="privacy-request-type"
                  value={requestType}
                  onValueChange={(v) => setRequestType(v as DataRequestType)}
                  options={[
                    { value: 'EXPORT', label: 'EXPORT (Data Archive)' },
                    { value: 'DELETION', label: 'DELETION (Customer PII Erasure)' },
                  ]}
                />
              </div>
            ) : null}

            <div className={`space-y-1 ${compactPortal ? 'md:col-span-4' : 'md:col-span-4'}`}>
              <Label htmlFor="privacy-subject-customer">
                {requestType === 'DELETION' ? 'Target Customer UUID *' : 'Customer UUID (Optional)'}
              </Label>
              <Input
                id="privacy-subject-customer"
                value={subjectCustomerId}
                onChange={(e) => setSubjectCustomerId(e.target.value)}
                placeholder={
                  compactPortal ? 'Leave blank for full workspace export' : '00000000-0000-0000-0000-...'
                }
              />
            </div>

            <div className={`space-y-1 ${compactPortal ? 'md:col-span-6' : 'md:col-span-3'}`}>
              <Label htmlFor="privacy-reason">Compliance Reason</Label>
              <Input
                id="privacy-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Customer DSAR export or erasure request"
              />
            </div>

            <div className="md:col-span-2">
              <Button type="submit" disabled={isCreating} className="w-full">
                {isCreating ? 'Submitting...' : compactPortal ? 'Request Export' : 'Submit Request'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3 sm:flex-row">
          <CardTitle className="text-sm">Request Queue &amp; Maker-Checker Approvals</CardTitle>
          {!compactPortal ? (
            <div className="flex flex-wrap items-center gap-2">
              {canApprove ? (
                <Input
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Reviewer decision note"
                  aria-label="Reviewer decision note"
                  className="h-8 w-52 text-xs"
                />
              ) : null}
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reason..."
                aria-label="Search data requests"
                className="h-8 w-44 text-xs"
              />
              <SelectField
                size="sm"
                aria-label="Filter by request type"
                className="w-32"
                value={typeFilter}
                onValueChange={(v) => {
                  setTypeFilter(v as 'ALL' | DataRequestType);
                  setPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'All Types' },
                  { value: 'EXPORT', label: 'Export' },
                  { value: 'DELETION', label: 'Deletion' },
                ]}
              />
              <SelectField
                size="sm"
                aria-label="Filter by request status"
                className="w-36"
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as 'ALL' | DataRequestStatus);
                  setPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'REQUESTED', label: 'Requested' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'PROCESSING', label: 'Processing' },
                  { value: 'COMPLETED', label: 'Completed' },
                  { value: 'REJECTED', label: 'Rejected' },
                  { value: 'FAILED', label: 'Failed' },
                ]}
              />
              <SelectField
                size="sm"
                aria-label="Sort data requests"
                className="w-36"
                value={`${sortBy ?? 'createdAt'}:${sortOrder}`}
                onValueChange={(val) => {
                  const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
                  sorting.onSortChange(nextField, nextOrder);
                }}
                options={[
                  { value: 'createdAt:desc', label: 'Newest First' },
                  { value: 'createdAt:asc', label: 'Oldest First' },
                  { value: 'status:asc', label: 'Status (A-Z)' },
                ]}
              />
            </div>
          ) : null}
        </CardHeader>
        <CardContent>
          {signedLink ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
              <div className="min-w-0 flex-1">
                <span className="font-medium">Short-lived download link ready</span> (expires{' '}
                {formatDhakaDateTime(signedLink.expiresAt)}):{' '}
                <a
                  href={signedLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all underline"
                >
                  {signedLink.url}
                </a>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSignedLink(null)}>
                Dismiss
              </Button>
            </div>
          ) : null}

          <StateBoundary
            isLoading={listQuery.isLoading}
            errorMessage={parseRtkError(listQuery.error)?.message}
            onRetry={() => void listQuery.refetch()}
            isEmpty={(listQuery.data?.data.length ?? 0) === 0}
            emptyTitle="No privacy requests found"
            emptyDescription="Submitted data exports and deletion requests appear here with maker-checker sign-off."
          >
            <div className="divide-y divide-border/35 rounded-xl border border-border/35">
              {listQuery.data?.data.map((row) => {
                const isSelfRequester = row.requestedBy === me?.user.id;
                return (
                  <div
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={row.requestType === 'DELETION' ? 'danger' : 'info'}>
                          {row.requestType === 'DELETION' ? (
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <FileArchive className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{row.requestType}</span>
                        </Badge>
                        <Badge tone={requestStatusTone(row.status)}>{row.status}</Badge>
                        {row.subjectCustomerName ? (
                          <span className="font-medium text-foreground">
                            Customer: {row.subjectCustomerName}
                          </span>
                        ) : row.subjectCustomerId ? (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {row.subjectCustomerId}
                          </span>
                        ) : (
                          <span className="font-medium text-foreground">Full Tenant Archive</span>
                        )}
                      </div>
                      <p className="text-muted-foreground">
                        Reason: {row.reason} • Requested by{' '}
                        <span className="font-medium text-foreground">
                          {row.requestedByName ?? row.requestedBy.slice(0, 8)}
                        </span>
                        {row.approvedBy
                          ? ` • Reviewed by ${row.approvedByName ?? row.approvedBy.slice(0, 8)}`
                          : ''}
                        {' • '}
                        {formatDhakaDateTime(row.createdAt)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.status === 'REQUESTED' && canApprove ? (
                        isSelfRequester ? (
                          <Badge tone="neutral">Awaiting peer reviewer</Badge>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isDeciding}
                              onClick={() => void handleDecide(row, 'APPROVED')}
                            >
                              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              <span>Approve</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isDeciding}
                              onClick={() => void handleDecide(row, 'REJECTED')}
                            >
                              <X className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                              <span>Reject</span>
                            </Button>
                          </>
                        )
                      ) : null}

                      {row.requestType === 'EXPORT' && row.status === 'COMPLETED' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isDownloading}
                          onClick={() => void handleDownload(row.id)}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Download ZIP</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
            {pagination && pagination.type === 'offset' ? (
              <div className="mt-3">
                <PaginationBar
                  standalone
                  page={pagination.page}
                  totalPages={pagination.totalPages}
                  total={pagination.total}
                  onPageChange={setPage}
                />
              </div>
            ) : null}
          </StateBoundary>
        </CardContent>
      </Card>
    </div>
  );
}
