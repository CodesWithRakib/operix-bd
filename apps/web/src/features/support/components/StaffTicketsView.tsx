'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import type { PriorityLevel, TicketStatus } from '@operix/contracts';
import { ArrowLeft, Lock, Paperclip, Send } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DataTable,
  Input,
  Label,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useAssignTicketMutation,
  useGetTicketAssigneesQuery,
  useGetTicketDetailQuery,
  useGetTicketsQuery,
  usePostTicketMessageMutation,
  useUpdateTicketStatusMutation,
} from '../api/support.api';
import {
  AttachmentChips,
  formatMinutesCompact,
  TicketMessageList,
  TicketSlaBadge,
  useTicketAttachmentUploader,
} from './TicketSharedWidgets';

export function StaffTicketsView({ ticketId }: { ticketId?: string }) {
  if (ticketId) {
    return <StaffTicketDetailView ticketId={ticketId} />;
  }
  return <StaffTicketsQueueView />;
}

function StaffTicketsQueueView() {
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? undefined;
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const ticketsQuery = useGetTicketsQuery({
    tenantId: activeTenantId,
    page,
    limit: 25,
    status: statusFilter === 'ALL' ? undefined : (statusFilter as never),
    priority: priorityFilter === 'ALL' ? undefined : (priorityFilter as never),
    category: categoryFilter === 'ALL' ? undefined : (categoryFilter as never),
    unassignedOnly: unassignedOnly || undefined,
    search: search.trim() || undefined,
  });

  const rows = ticketsQuery.data?.data ?? [];
  const pagination = ticketsQuery.data?.meta?.pagination;
  const parsedErr = parseRtkError(ticketsQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Client Support Ticket Queue"
        description="Manage seller-reported escalations, SLA clocks, internal staff notes, and resolutions."
      />

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <div className="min-w-52 flex-1 space-y-1">
            <Label htmlFor="staff-tkt-search" className="text-[11px]">
              Search
            </Label>
            <Input
              id="staff-tkt-search"
              placeholder="Search TKT-2026-... or subject"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-40 space-y-1">
            <Label htmlFor="staff-tkt-status" className="text-[11px]">
              Status
            </Label>
            <NativeSelect
              id="staff-tkt-status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">Open</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="WAITING_ON_CLIENT">Waiting on Client</option>
              <option value="ESCALATED">Escalated</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </NativeSelect>
          </div>
          <div className="w-36 space-y-1">
            <Label htmlFor="staff-tkt-priority" className="text-[11px]">
              Priority
            </Label>
            <NativeSelect
              id="staff-tkt-priority"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All Priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="NORMAL">Normal</option>
              <option value="LOW">Low</option>
            </NativeSelect>
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="staff-tkt-category" className="text-[11px]">
              Category
            </Label>
            <NativeSelect
              id="staff-tkt-category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All Categories</option>
              <option value="ORDERS_DELIVERY">Orders & Delivery</option>
              <option value="BILLING_INVOICE">Billing & Invoice</option>
              <option value="RETURNS_REFUNDS">Returns & Refunds</option>
              <option value="CHANNELS_INTEGRATION">Channels & Integration</option>
              <option value="ACCOUNT_POLICY">Account & Policy</option>
              <option value="TECHNICAL_ESCALATION">Technical Escalation</option>
              <option value="GENERAL">General</option>
            </NativeSelect>
          </div>
          <div className="flex items-center gap-2 pb-1.5">
            <Checkbox
              id="staff-tkt-unassigned"
              checked={unassignedOnly}
              onCheckedChange={(checked) => {
                setUnassignedOnly(Boolean(checked));
                setPage(1);
              }}
            />
            <Label htmlFor="staff-tkt-unassigned" className="cursor-pointer text-xs">
              Unassigned Only
            </Label>
          </div>
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={ticketsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void ticketsQuery.refetch()}
        isEmpty={rows.length === 0}
        emptyTitle="No support tickets matching filter"
      >
        <Card>
          <CardContent className="p-0">
            <DataTable
              data={rows}
              getRowKey={(r) => r.id}
              columns={[
                {
                  key: 'ticket',
                  header: 'Ticket',
                  render: (row) => (
                    <Link href={`/app/support/tickets/${row.id}`} className="block hover:underline">
                      <p className="font-mono text-[11px] font-semibold text-primary">
                        {row.ticketNumber}
                      </p>
                      <p className="text-xs font-medium text-foreground">{row.subject}</p>
                    </Link>
                  ),
                },
                {
                  key: 'client',
                  header: 'Client Org',
                  render: (row) => (
                    <span className="text-xs text-muted-foreground">
                      {row.tenantName ?? row.tenantId.slice(0, 8)}
                    </span>
                  ),
                },
                {
                  key: 'assignee',
                  header: 'Assignee',
                  render: (row) => (
                    <span className="text-xs text-foreground">
                      {row.assignedUserName ?? 'Unassigned'}
                    </span>
                  ),
                },
                {
                  key: 'priority',
                  header: 'Priority',
                  render: (row) => <StatusBadge status={row.priority} />,
                },
                {
                  key: 'sla',
                  header: 'SLA',
                  render: (row) => (
                    <TicketSlaBadge state={row.slaState} remainingMinutes={row.slaRemainingMinutes} />
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (row) => <StatusBadge status={row.status} />,
                },
                {
                  key: 'updated',
                  header: 'Updated',
                  render: (row) => (
                    <span className="text-xs text-muted-foreground">
                      {formatDhakaDateTime(row.updatedAt)}
                    </span>
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>

        {pagination && pagination.type === 'offset' && pagination.totalPages > 1 ? (
          <div className="flex items-center justify-end gap-2 text-xs">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="text-muted-foreground">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
      </StateBoundary>
    </div>
  );
}

function StaffTicketDetailView({ ticketId }: { ticketId: string }) {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? undefined;
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('support.tickets.manage');
  const canReply = permSet.has('support.tickets.reply');

  const detailQuery = useGetTicketDetailQuery({ ticketId, tenantId: activeTenantId });
  const ticket = detailQuery.data?.data;

  const assigneesQuery = useGetTicketAssigneesQuery(
    { tenantId: ticket?.tenantId ?? activeTenantId },
    { skip: !canManage },
  );
  const [assignTicket, { isLoading: isAssigning }] = useAssignTicketMutation();
  const [updateStatus, { isLoading: isUpdatingStatus }] = useUpdateTicketStatusMutation();
  const [postMessage, { isLoading: isPosting }] = usePostTicketMessageMutation();

  const [isInternalNote, setIsInternalNote] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [nextStatus, setNextStatus] = useState<string>('');
  const [nextPriority, setNextPriority] = useState<string>('');
  const [statusReason, setStatusReason] = useState('');
  const [actionErr, setActionErr] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploader = useTicketAttachmentUploader(ticket?.tenantId ?? activeTenantId);
  const parsedErr = parseRtkError(detailQuery.error);

  const handleAssign = async (assignedUserId: string) => {
    if (!ticket) return;
    setActionErr(null);
    try {
      await assignTicket({
        ticketId: ticket.id,
        tenantId: ticket.tenantId,
        body: { assignedUserId: assignedUserId === 'UNASSIGNED' ? null : assignedUserId },
      }).unwrap();
    } catch (err) {
      const parsed = parseRtkError(err);
      setActionErr(parsed?.message ?? 'Failed assigning ticket.');
    }
  };

  const handleStatusSave = async () => {
    if (!ticket) return;
    setActionErr(null);
    try {
      await updateStatus({
        ticketId: ticket.id,
        tenantId: ticket.tenantId,
        body: {
          status: (nextStatus || ticket.status) as TicketStatus,
          priority: (nextPriority || ticket.priority) as PriorityLevel,
          reason: statusReason.trim() || undefined,
        },
      }).unwrap();
      setStatusReason('');
    } catch (err) {
      const parsed = parseRtkError(err);
      setActionErr(parsed?.message ?? 'Failed updating ticket status.');
    }
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    setActionErr(null);
    if (!replyBody.trim()) {
      setActionErr('Message text is required.');
      return;
    }
    try {
      await postMessage({
        ticketId: ticket.id,
        tenantId: ticket.tenantId,
        body: {
          body: replyBody.trim(),
          isInternalNote,
          attachments: uploader.attachments.length > 0 ? uploader.attachments : undefined,
        },
      }).unwrap();
      setReplyBody('');
      uploader.resetAttachments();
    } catch (err) {
      const parsed = parseRtkError(err);
      setActionErr(parsed?.message ?? 'Failed posting message.');
    }
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void detailQuery.refetch()}
      isEmpty={!ticket}
      emptyTitle="Ticket not found"
    >
      {ticket ? (
        <div className="space-y-4">
          <PageHeader
            title={`${ticket.ticketNumber} · ${ticket.subject}`}
            description={`${ticket.tenantName ?? 'Client'} · Created ${formatDhakaDateTime(ticket.createdAt)}`}
            actions={
              <Button variant="outline" size="sm" asChild>
                <Link href="/app/support/tickets">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>All Tickets</span>
                </Link>
              </Button>
            }
          />

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                    <span>Ticket Thread & Internal Notes</span>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={ticket.status} />
                      <StatusBadge status={ticket.priority} />
                    </div>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <TicketMessageList messages={ticket.messages} />

                  {canReply ? (
                    <form
                      onSubmit={(e) => void handlePost(e)}
                      className={cn(
                        'space-y-3 rounded-xl border p-3.5 text-xs transition-colors',
                        isInternalNote
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-border/60 bg-muted/20',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="staff-internal-note-toggle"
                            checked={isInternalNote}
                            onCheckedChange={(checked) => setIsInternalNote(Boolean(checked))}
                          />
                          <Label
                            htmlFor="staff-internal-note-toggle"
                            className="flex cursor-pointer items-center gap-1.5 font-semibold"
                          >
                            <Lock className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                            <span>Internal Staff Note (Hidden from Client Portal)</span>
                          </Label>
                        </div>
                        {isInternalNote ? (
                          <Badge tone="warning" className="border-amber-300 text-amber-900">
                            Staff Only
                          </Badge>
                        ) : (
                          <Badge tone="info">Public Reply (Visible to Seller)</Badge>
                        )}
                      </div>

                      <Textarea
                        rows={3}
                        placeholder={
                          isInternalNote
                            ? 'Add internal investigation note or escalation context...'
                            : 'Write public response visible to the seller portal...'
                        }
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                      />

                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploader.uploadFile(file);
                          e.target.value = '';
                        }}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={uploader.isUploading}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{uploader.isUploading ? 'Uploading...' : 'Attach'}</span>
                          </Button>
                          <AttachmentChips
                            attachments={uploader.attachments}
                            onRemove={uploader.removeAttachment}
                          />
                        </div>
                        <Button type="submit" size="sm" disabled={isPosting || uploader.isUploading}>
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isPosting
                              ? 'Posting...'
                              : isInternalNote
                                ? 'Save Internal Note'
                                : 'Send Public Reply'}
                          </span>
                        </Button>
                      </div>

                      {uploader.uploadError ? (
                        <p className="text-[11px] font-medium text-destructive">
                          {uploader.uploadError}
                        </p>
                      ) : null}
                      {actionErr ? (
                        <p className="text-xs font-medium text-destructive">{actionErr}</p>
                      ) : null}
                    </form>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>SLA & Workflow Controls</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-2.5">
                    <span className="text-muted-foreground">SLA Clock</span>
                    <TicketSlaBadge
                      state={ticket.sla.state}
                      remainingMinutes={ticket.sla.remainingMinutes}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                    <div className="rounded border border-border/50 p-2">
                      <p>Elapsed</p>
                      <p className="font-mono text-xs font-semibold text-foreground">
                        {formatMinutesCompact(ticket.sla.elapsedBusinessMinutes)}
                      </p>
                    </div>
                    <div className="rounded border border-border/50 p-2">
                      <p>Target</p>
                      <p className="font-mono text-xs font-semibold text-foreground">
                        {formatMinutesCompact(ticket.sla.targetMinutes)}
                      </p>
                    </div>
                  </div>

                  {ticket.relatedEntityLabel ? (
                    <div className="rounded border border-border/50 p-2 text-[11px]">
                      <span className="text-muted-foreground">Linked Entity: </span>
                      <span className="font-medium text-foreground">{ticket.relatedEntityLabel}</span>
                    </div>
                  ) : null}

                  {canManage ? (
                    <>
                      <div className="space-y-1">
                        <Label htmlFor="staff-tkt-assignee" className="text-[11px]">
                          Assigned Agent
                        </Label>
                        <NativeSelect
                          id="staff-tkt-assignee"
                          disabled={isAssigning}
                          value={ticket.assignedUserId ?? 'UNASSIGNED'}
                          onChange={(e) => void handleAssign(e.target.value)}
                        >
                          <option value="UNASSIGNED">Unassigned</option>
                          {(assigneesQuery.data?.data ?? []).map((u) => (
                            <option key={u.userId} value={u.userId}>
                              {u.fullName}
                              {u.roleCodes.length > 0 ? ` (${u.roleCodes.join(', ')})` : ''}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="staff-tkt-set-status" className="text-[11px]">
                            Status
                          </Label>
                          <NativeSelect
                            id="staff-tkt-set-status"
                            value={nextStatus || ticket.status}
                            onChange={(e) => setNextStatus(e.target.value)}
                          >
                            <option value="OPEN">Open</option>
                            <option value="IN_PROGRESS">In Progress</option>
                            <option value="WAITING_ON_CLIENT">Waiting on Client (Pause SLA)</option>
                            <option value="ESCALATED">Escalated</option>
                            <option value="RESOLVED">Resolved</option>
                            <option value="CLOSED">Closed</option>
                          </NativeSelect>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="staff-tkt-set-pri" className="text-[11px]">
                            Priority
                          </Label>
                          <NativeSelect
                            id="staff-tkt-set-pri"
                            value={nextPriority || ticket.priority}
                            onChange={(e) => setNextPriority(e.target.value)}
                          >
                            <option value="LOW">Low</option>
                            <option value="NORMAL">Normal</option>
                            <option value="HIGH">High</option>
                            <option value="URGENT">Urgent</option>
                          </NativeSelect>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="staff-tkt-reason" className="text-[11px]">
                          Transition Note (Optional)
                        </Label>
                        <Input
                          id="staff-tkt-reason"
                          placeholder="Reason for status/priority update"
                          value={statusReason}
                          onChange={(e) => setStatusReason(e.target.value)}
                        />
                      </div>

                      <Button
                        size="sm"
                        className="w-full"
                        disabled={isUpdatingStatus}
                        onClick={() => void handleStatusSave()}
                      >
                        {isUpdatingStatus ? 'Updating...' : 'Apply Status / Priority'}
                      </Button>
                    </>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Audit Timeline</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-[11px]">
                  {ticket.events.map((ev) => (
                    <div key={ev.id} className="border-l-2 border-border pl-2.5 py-0.5">
                      <p className="font-medium text-foreground">
                        {ev.eventType.replaceAll('_', ' ')}
                      </p>
                      <p className="text-muted-foreground">
                        {ev.actorName ?? 'System'} · {formatDhakaDateTime(ev.createdAt)}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </StateBoundary>
  );
}
