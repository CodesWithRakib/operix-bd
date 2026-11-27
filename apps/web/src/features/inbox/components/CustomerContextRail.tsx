'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatBdtMinor, type AssignableAgentDto, type ConversationDetailDto } from '@operix/contracts';
import { CheckCircle2, Plus, RotateCcw, ShoppingBag, Tag, UserRound, X } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
} from '@operix/ui';
import { CreateOrderDrawer } from '../../orders/components/CreateOrderDrawer';
import {
  useAssignConversationMutation,
  useReopenConversationMutation,
  useResolveConversationMutation,
  useUpdateConversationTagsMutation,
} from '../api/inbox.api';
import { ChannelBadge } from './ChannelIcon';

interface CustomerContextRailProps {
  conversation: ConversationDetailDto;
  agents: AssignableAgentDto[];
  canAssign: boolean;
  canResolve: boolean;
  canCreateOrder?: boolean;
  tenantId?: string;
}

export function CustomerContextRail({
  conversation,
  agents,
  canAssign,
  canResolve,
  canCreateOrder = false,
  tenantId,
}: CustomerContextRailProps) {
  const [tagInput, setTagInput] = useState('');
  const [createOrderOpen, setCreateOrderOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [assignConversation, assignState] = useAssignConversationMutation();
  const [resolveConversation, resolveState] = useResolveConversationMutation();
  const [reopenConversation, reopenState] = useReopenConversationMutation();
  const [updateTags, tagsState] = useUpdateConversationTagsMutation();

  const handleAssignChange = async (value: string) => {
    setActionError(null);
    try {
      await assignConversation({
        conversationId: conversation.id,
        body: {
          assignedUserId: value === 'UNASSIGNED' ? null : value,
        },
      }).unwrap();
    } catch {
      setActionError('Failed to update assignee.');
    }
  };

  const handleStatusAction = async () => {
    setActionError(null);
    try {
      if (conversation.status === 'RESOLVED' || conversation.status === 'ARCHIVED') {
        await reopenConversation({ conversationId: conversation.id, body: {} }).unwrap();
      } else {
        await resolveConversation({ conversationId: conversation.id, body: {} }).unwrap();
      }
    } catch {
      setActionError('Status transition failed.');
    }
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned) return;
    if (conversation.tags.includes(cleaned)) {
      setTagInput('');
      return;
    }
    setActionError(null);
    try {
      await updateTags({
        conversationId: conversation.id,
        body: { tags: [...conversation.tags, cleaned] },
      }).unwrap();
      setTagInput('');
    } catch {
      setActionError('Failed to add tag.');
    }
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    setActionError(null);
    try {
      await updateTags({
        conversationId: conversation.id,
        body: { tags: conversation.tags.filter((t) => t !== tagToRemove) },
      }).unwrap();
    } catch {
      setActionError('Failed to remove tag.');
    }
  };

  const customer = conversation.customer;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto rounded-2xl border border-border/35 bg-card p-3 text-xs">
      <div className="space-y-2 border-b border-border/35 pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold text-foreground">
            <UserRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Customer Profile</span>
          </span>
          <Link
            href={`/app/operations/customers/${customer.id}`}
            className="font-medium text-primary hover:underline"
          >
            360° →
          </Link>
        </div>

        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">{customer.displayName}</p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {customer.phoneMasked ?? 'No phone on file'}
          </p>
          {customer.addressMasked ? (
            <p className="text-[11px] text-muted-foreground">{customer.addressMasked}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {customer.channels.map((ch) => (
            <ChannelBadge key={ch} channel={ch} />
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="rounded-xl bg-muted/45 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">Total Orders</p>
            <p className="text-sm font-semibold tabular-nums text-foreground">
              {customer.totalOrdersCount}
            </p>
          </div>
          <div className="rounded-xl bg-muted/45 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">RTO History</p>
            <p className="text-sm font-semibold tabular-nums text-foreground">
              {customer.rtoCount}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5 border-b border-border/35 pb-3">
        <div className="flex items-center justify-between gap-2">
          <Label>Assignee & Workflow</Label>
          <StatusBadge status={conversation.status} />
        </div>

        <Select
          value={conversation.assignedUserId ?? 'UNASSIGNED'}
          onValueChange={handleAssignChange}
          disabled={!canAssign || assignState.isLoading}
        >
          <SelectTrigger aria-label="Assign agent">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="UNASSIGNED">Unassigned</SelectItem>
            {agents.map((agent) => (
              <SelectItem key={agent.userId} value={agent.userId}>
                {agent.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {canResolve ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={resolveState.isLoading || reopenState.isLoading}
            onClick={handleStatusAction}
          >
            {conversation.status === 'RESOLVED' || conversation.status === 'ARCHIVED' ? (
              <>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reopen Thread</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark Resolved</span>
              </>
            )}
          </Button>
        ) : null}

        {actionError ? <p className="text-[11px] text-rose-600">{actionError}</p> : null}
      </div>

      <div className="space-y-2 border-b border-border/35 pb-3">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Tag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Tags ({conversation.tags.length}/15)</span>
        </div>

        <div className="flex flex-wrap gap-1">
          {conversation.tags.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">No tags added</span>
          ) : (
            conversation.tags.map((t) => (
              <Badge key={t} tone="neutral" className="gap-1 py-0.5 pr-1 text-[11px]">
                <span>{t}</span>
                {canResolve ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove tag ${t}`}
                    onClick={() => void handleRemoveTag(t)}
                    className="h-3.5 w-3.5 rounded-full p-0 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </Button>
                ) : null}
              </Badge>
            ))
          )}
        </div>

        {canResolve ? (
          <form onSubmit={handleAddTag} className="flex items-center gap-1.5 pt-1">
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Add tag..."
              aria-label="New conversation tag"
              className="h-7 rounded-lg text-xs"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              aria-label="Add conversation tag"
              disabled={tagsState.isLoading}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </Button>
          </form>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <ShoppingBag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Linked Orders</span>
          </div>
          {canCreateOrder ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => setCreateOrderOpen(true)}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>Create Order</span>
            </Button>
          ) : null}
        </div>
        {conversation.linkedOrders.length === 0 ? (
          <p className="rounded-xl bg-muted/45 px-2.5 py-2 text-[11px] text-muted-foreground">
            No linked orders yet.
          </p>
        ) : (
          <div className="space-y-1.5">
            {conversation.linkedOrders.map((ord) => (
              <Link
                key={ord.id}
                href={`/app/operations/orders/${ord.id}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/35 px-2.5 py-1.5 transition-colors hover:bg-muted/45"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-[11px] font-medium text-foreground">
                    {ord.orderNumber}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {formatBdtMinor(ord.totalMinor, 'en')}
                  </p>
                </div>
                <StatusBadge status={ord.status} />
              </Link>
            ))}
          </div>
        )}
      </div>

      {canCreateOrder ? (
        <CreateOrderDrawer
          open={createOrderOpen}
          onOpenChange={setCreateOrderOpen}
          tenantId={tenantId ?? conversation.tenantId}
          presetCustomer={{
            id: customer.id,
            displayName: customer.displayName,
          }}
          sourceConversationId={conversation.id}
        />
      ) : null}
    </div>
  );
}
