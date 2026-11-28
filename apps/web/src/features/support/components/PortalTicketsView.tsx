'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { TicketCategory, PriorityLevel, TicketRelatedEntityType } from '@operix/contracts';
import { ArrowLeft, LifeBuoy, Paperclip, Plus, Send } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  Input,
  Label,
  PageHeader,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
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
  useCreateTicketMutation,
  useGetTicketDetailQuery,
  useGetTicketsQuery,
  usePostTicketMessageMutation,
  useSubmitTicketCsatMutation,
} from '../api/support.api';
import {
  AttachmentChips,
  CsatRatingWidget,
  TicketMessageList,
  TicketSlaBadge,
  useTicketAttachmentUploader,
} from './TicketSharedWidgets';

export function PortalTicketsView({ ticketId }: { ticketId?: string }) {
  if (ticketId) {
    return <PortalTicketDetailView ticketId={ticketId} />;
  }
  return <PortalTicketsQueueView />;
}

function PortalTicketsQueueView() {
  const router = useRouter();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canReply = permSet.has('support.tickets.reply');

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'updatedAt',
      initialSortOrder: 'desc',
    });

  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState<TicketCategory>('ORDERS_DELIVERY');
  const [priority, setPriority] = useState<PriorityLevel>('NORMAL');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [relatedType, setRelatedType] = useState<string>('NONE');
  const [relatedId, setRelatedId] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploader = useTicketAttachmentUploader(tenantId);

  const ticketsQuery = useGetTicketsQuery(
    {
      tenantId,
      page,
      limit: 20,
      status: statusFilter === 'ALL' ? undefined : (statusFilter as never),
      priority: priorityFilter === 'ALL' ? undefined : (priorityFilter as never),
      category: categoryFilter === 'ALL' ? undefined : (categoryFilter as never),
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !tenantId },
  );
  const [createTicket, { isLoading: isCreating }] = useCreateTicketMutation();

  const rows = ticketsQuery.data?.data ?? [];
  const pagination = ticketsQuery.data?.meta?.pagination;
  const parsedErr = parseRtkError(ticketsQuery.error);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (subject.trim().length < 4 || body.trim().length < 4) {
      setFormErr('Please enter a subject and description (at least 4 characters each).');
      return;
    }
    if (relatedType !== 'NONE' && !relatedId.trim()) {
      setFormErr('Please provide the linked record UUID or choose No Linked Entity.');
      return;
    }

    try {
      const created = await createTicket({
        tenantId,
        body: {
          category,
          priority,
          subject: subject.trim(),
          body: body.trim(),
          attachments: uploader.attachments.length > 0 ? uploader.attachments : undefined,
          relatedEntityType:
            relatedType === 'NONE' ? undefined : (relatedType as TicketRelatedEntityType),
          relatedEntityId: relatedType === 'NONE' ? undefined : relatedId.trim(),
        },
      }).unwrap();
      setCreateOpen(false);
      setSubject('');
      setBody('');
      setRelatedType('NONE');
      setRelatedId('');
      uploader.resetAttachments();
      router.push(`/portal/tickets/${created.data.id}`);
    } catch (err) {
      const parsed = parseRtkError(err);
      setFormErr(parsed?.message ?? 'Failed to create support ticket.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Seller Support Tickets"
        description="Raise operational escalations, billing inquiries, and courier support tickets directly with Operix BD."
        actions={
          canReply ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Ticket</span>
            </Button>
          ) : null
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <div className="min-w-52 flex-1 space-y-1">
            <Label htmlFor="portal-ticket-search" className="text-[11px]">
              Search
            </Label>
            <Input
              id="portal-ticket-search"
              placeholder="Search TKT-2026-... or subject"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="w-40 space-y-1">
            <Label htmlFor="portal-ticket-status" className="text-[11px]">
              Status
            </Label>
            <SelectField
              id="portal-ticket-status"
              size="sm"
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Statuses' },
                { value: 'OPEN', label: 'Open' },
                { value: 'IN_PROGRESS', label: 'In Progress' },
                { value: 'WAITING_ON_CLIENT', label: 'Waiting on You' },
                { value: 'ESCALATED', label: 'Escalated' },
                { value: 'RESOLVED', label: 'Resolved' },
                { value: 'CLOSED', label: 'Closed' },
              ]}
            />
          </div>
          <div className="w-36 space-y-1">
            <Label htmlFor="portal-ticket-priority" className="text-[11px]">
              Priority
            </Label>
            <SelectField
              id="portal-ticket-priority"
              size="sm"
              value={priorityFilter}
              onValueChange={(v) => {
                setPriorityFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Priorities' },
                { value: 'URGENT', label: 'Urgent' },
                { value: 'HIGH', label: 'High' },
                { value: 'NORMAL', label: 'Normal' },
                { value: 'LOW', label: 'Low' },
              ]}
            />
          </div>
          <div className="w-48 space-y-1">
            <Label htmlFor="portal-ticket-category" className="text-[11px]">
              Category
            </Label>
            <SelectField
              id="portal-ticket-category"
              size="sm"
              value={categoryFilter}
              onValueChange={(v) => {
                setCategoryFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Categories' },
                { value: 'ORDERS_DELIVERY', label: 'Orders & Delivery' },
                { value: 'BILLING_INVOICE', label: 'Billing & Invoice' },
                { value: 'RETURNS_REFUNDS', label: 'Returns & Refunds' },
                { value: 'CHANNELS_INTEGRATION', label: 'Channels & Integration' },
                { value: 'ACCOUNT_POLICY', label: 'Account & Policy' },
                { value: 'TECHNICAL_ESCALATION', label: 'Technical Escalation' },
                { value: 'GENERAL', label: 'General' },
              ]}
            />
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
        emptyTitle="No support tickets found"
        emptyDescription="Click New Ticket above if you need assistance from your dedicated Operix operations team."
      >
        <DataTable
          data={rows}
          getRowKey={(r) => r.id}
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
              key: 'ticketNumber',
              header: 'Ticket',
              sortable: true,
              sortKey: 'ticketNumber',
              render: (row) => (
                <Link href={`/portal/tickets/${row.id}`} className="block hover:underline">
                  <p className="font-mono text-[11px] font-semibold text-primary">
                    {row.ticketNumber}
                  </p>
                  <p className="text-xs font-medium text-foreground">{row.subject}</p>
                </Link>
              ),
            },
            {
              key: 'category',
              header: 'Category',
              sortable: true,
              sortKey: 'category',
              render: (row) => (
                <span className="text-xs text-muted-foreground">
                  {row.category.replaceAll('_', ' ')}
                </span>
              ),
            },
            {
              key: 'priority',
              header: 'Priority',
              sortable: true,
              sortKey: 'priority',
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
              sortable: true,
              sortKey: 'status',
              render: (row) => <StatusBadge status={row.status} />,
            },
            {
              key: 'updatedAt',
              header: 'Updated',
              sortable: true,
              sortKey: 'updatedAt',
              render: (row) => (
                <span className="text-xs text-muted-foreground">
                  {formatDhakaDateTime(row.updatedAt)}
                </span>
              ),
            },
          ]}
        />
      </StateBoundary>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Create Support Ticket</span>
            </SheetTitle>
            <SheetDescription>
              Submit an escalation or support request for your active workspace.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="flex flex-1 flex-col text-xs">
            <SheetBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="new-tkt-cat">Category</Label>
                  <SelectField
                    id="new-tkt-cat"
                    value={category}
                    onValueChange={(v) => setCategory(v as TicketCategory)}
                    options={[
                      { value: 'ORDERS_DELIVERY', label: 'Orders & Delivery' },
                      { value: 'BILLING_INVOICE', label: 'Billing & Invoice' },
                      { value: 'RETURNS_REFUNDS', label: 'Returns & Refunds' },
                      { value: 'CHANNELS_INTEGRATION', label: 'Channels & Integration' },
                      { value: 'ACCOUNT_POLICY', label: 'Account & Policy' },
                      { value: 'TECHNICAL_ESCALATION', label: 'Technical Escalation' },
                      { value: 'GENERAL', label: 'General' },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-tkt-pri">Priority</Label>
                  <SelectField
                    id="new-tkt-pri"
                    value={priority}
                    onValueChange={(v) => setPriority(v as PriorityLevel)}
                    options={[
                      { value: 'LOW', label: 'Low' },
                      { value: 'NORMAL', label: 'Normal' },
                      { value: 'HIGH', label: 'High' },
                      { value: 'URGENT', label: 'Urgent' },
                    ]}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="new-tkt-subject">Subject</Label>
                <Input
                  id="new-tkt-subject"
                  placeholder="Brief summary of the issue"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="new-tkt-rel-type">Linked Record (Optional)</Label>
                  <SelectField
                    id="new-tkt-rel-type"
                    value={relatedType}
                    onValueChange={setRelatedType}
                    options={[
                      { value: 'NONE', label: 'No Linked Record' },
                      { value: 'order', label: 'Order' },
                      { value: 'shipment', label: 'Shipment' },
                      { value: 'invoice', label: 'Invoice' },
                      { value: 'return_request', label: 'Return Request' },
                    ]}
                  />
                </div>
                {relatedType !== 'NONE' ? (
                  <div className="space-y-1">
                    <Label htmlFor="new-tkt-rel-id">Record UUID</Label>
                    <Input
                      id="new-tkt-rel-id"
                      placeholder="Paste record UUID"
                      value={relatedId}
                      onChange={(e) => setRelatedId(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>

              <div className="space-y-1">
                <Label htmlFor="new-tkt-body">Description</Label>
                <Textarea
                  id="new-tkt-body"
                  rows={4}
                  placeholder="Provide details, order numbers, or courier tracking information..."
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-2">
                <Input
                  ref={fileInputRef}
                  type="file"
                  aria-label="Attach ticket file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploader.uploadFile(file);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={uploader.isUploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{uploader.isUploading ? 'Uploading...' : 'Attach File'}</span>
                  </Button>
                  <AttachmentChips
                    attachments={uploader.attachments}
                    onRemove={uploader.removeAttachment}
                  />
                </div>
                {uploader.uploadError ? (
                  <p className="text-[11px] font-medium text-destructive">{uploader.uploadError}</p>
                ) : null}
              </div>

              {formErr ? <p className="text-xs font-medium text-destructive">{formErr}</p> : null}
            </SheetBody>

            <SheetFooter>
              <Button type="button" size="sm" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isCreating || uploader.isUploading}>
                {isCreating ? 'Submitting...' : 'Submit Ticket'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function PortalTicketDetailView({ ticketId }: { ticketId: string }) {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canReply = permSet.has('support.tickets.reply');

  const detailQuery = useGetTicketDetailQuery(
    { ticketId, tenantId },
    { skip: !tenantId },
  );
  const [postMessage, { isLoading: isPosting }] = usePostTicketMessageMutation();
  const [submitCsat, { isLoading: isSubmittingCsat }] = useSubmitTicketCsatMutation();

  const [replyBody, setReplyBody] = useState('');
  const [replyErr, setReplyErr] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploader = useTicketAttachmentUploader(tenantId);

  const ticket = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    setReplyErr(null);
    if (!replyBody.trim()) {
      setReplyErr('Reply message cannot be empty.');
      return;
    }
    try {
      await postMessage({
        ticketId,
        tenantId,
        body: {
          body: replyBody.trim(),
          isInternalNote: false,
          attachments: uploader.attachments.length > 0 ? uploader.attachments : undefined,
        },
      }).unwrap();
      setReplyBody('');
      uploader.resetAttachments();
    } catch (err) {
      const parsed = parseRtkError(err);
      setReplyErr(parsed?.message ?? 'Failed to send reply.');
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
            description={`${ticket.category.replaceAll('_', ' ')} · Created ${formatDhakaDateTime(ticket.createdAt)}`}
            actions={
              <Button variant="outline" size="sm" asChild>
                <Link href="/portal/tickets">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back to Tickets</span>
                </Link>
              </Button>
            }
          />

          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={ticket.status} />
            <StatusBadge status={ticket.priority} />
            <TicketSlaBadge state={ticket.sla.state} remainingMinutes={ticket.sla.remainingMinutes} />
            {ticket.relatedEntityLabel ? (
              <Badge tone="neutral">Ref: {ticket.relatedEntityLabel}</Badge>
            ) : null}
          </div>

          <CsatRatingWidget
            ticket={ticket}
            canSubmit={canReply}
            isSubmitting={isSubmittingCsat}
            onSubmit={async (score, comment) => {
              await submitCsat({
                ticketId: ticket.id,
                tenantId,
                body: { score, comment },
              }).unwrap();
            }}
          />

          <Card>
            <CardHeader>
              <CardTitle>Conversation Thread</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <TicketMessageList messages={ticket.messages} />

              {canReply && ticket.status !== 'CLOSED' ? (
                <form
                  onSubmit={(e) => void handleReply(e)}
                  className="space-y-2.5 border-t border-border/35 pt-4 text-xs"
                >
                  <Label htmlFor="portal-ticket-reply">Add Reply</Label>
                  <Textarea
                    id="portal-ticket-reply"
                    rows={3}
                    placeholder="Write a reply for the Operix BD support team..."
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                  />
                  <Input
                    ref={fileInputRef}
                    type="file"
                    aria-label="Attach reply file"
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
                      <span>{isPosting ? 'Sending...' : 'Send Reply'}</span>
                    </Button>
                  </div>
                  {uploader.uploadError ? (
                    <p className="text-[11px] font-medium text-destructive">{uploader.uploadError}</p>
                  ) : null}
                  {replyErr ? <p className="text-xs font-medium text-destructive">{replyErr}</p> : null}
                </form>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </StateBoundary>
  );
}
