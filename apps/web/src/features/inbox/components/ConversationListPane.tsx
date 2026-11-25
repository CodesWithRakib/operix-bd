'use client';

import type {
  ChannelType,
  ConversationListDto,
  ConversationPresetQueue,
  ConversationStatus,
  PriorityLevel,
} from '@operix/contracts';
import { Inbox, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  cn,
} from '@operix/ui';
import { ChannelBadge } from './ChannelIcon';

interface ConversationListPaneProps {
  queue: ConversationPresetQueue;
  onQueueChange: (queue: ConversationPresetQueue) => void;
  canViewUnassigned: boolean;
  conversations: ConversationListDto[];
  selectedConversationId: string | null;
  onSelectConversation: (conversationId: string) => void;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  search: string;
  onSearchChange: (val: string) => void;
  channelFilter: string;
  onChannelFilterChange: (val: string) => void;
  statusFilter: string;
  onStatusFilterChange: (val: string) => void;
  priorityFilter: string;
  onPriorityFilterChange: (val: string) => void;
  unreadOnly: boolean;
  onUnreadOnlyChange: (val: boolean) => void;
}

function formatShortAge(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

export function ConversationListPane({
  queue,
  onQueueChange,
  canViewUnassigned,
  conversations,
  selectedConversationId,
  onSelectConversation,
  isLoading,
  isError,
  onRetry,
  search,
  onSearchChange,
  channelFilter,
  onChannelFilterChange,
  statusFilter,
  onStatusFilterChange,
  priorityFilter,
  onPriorityFilterChange,
  unreadOnly,
  onUnreadOnlyChange,
}: ConversationListPaneProps) {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border/60 bg-card">
      <div className="space-y-2 border-b border-border/60 p-3">
        <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-muted/50 p-1">
          <button
            type="button"
            onClick={() => onQueueChange('all')}
            className={cn(
              'flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
              queue === 'all' ? 'bg-card text-foreground border border-border/60' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => onQueueChange('assigned')}
            className={cn(
              'flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
              queue === 'assigned'
                ? 'bg-card text-foreground border border-border/60'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            Assigned
          </button>
          {canViewUnassigned ? (
            <button
              type="button"
              onClick={() => onQueueChange('unassigned')}
              className={cn(
                'flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
                queue === 'unassigned'
                  ? 'bg-card text-foreground border border-border/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Unassigned
            </button>
          ) : null}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search customer or message..."
            className="h-8 pl-8 text-xs"
            aria-label="Search conversations"
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <Select value={channelFilter} onValueChange={onChannelFilterChange}>
            <SelectTrigger className="h-7 px-2 text-[11px]" aria-label="Filter channel">
              <SelectValue placeholder="Channel" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Channels</SelectItem>
              {(['MESSENGER', 'INSTAGRAM', 'WHATSAPP', 'WEBSITE_CHAT'] as ChannelType[]).map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={onStatusFilterChange}>
            <SelectTrigger className="h-7 px-2 text-[11px]" aria-label="Filter status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Status</SelectItem>
              {(['OPEN', 'PENDING', 'RESOLVED', 'ARCHIVED', 'SPAM'] as ConversationStatus[]).map(
                (s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>

          <Select value={priorityFilter} onValueChange={onPriorityFilterChange}>
            <SelectTrigger className="h-7 px-2 text-[11px]" aria-label="Filter priority">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Priority</SelectItem>
              {(['URGENT', 'HIGH', 'NORMAL', 'LOW'] as PriorityLevel[]).map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <button
            type="button"
            onClick={() => onUnreadOnlyChange(!unreadOnly)}
            className={cn(
              'rounded-md border px-2 py-0.5 font-medium transition-colors cursor-pointer',
              unreadOnly
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border/60 text-muted-foreground hover:text-foreground',
            )}
          >
            {unreadOnly ? 'Unread Only ✓' : 'Unread Only'}
          </button>
          <span className="tabular-nums text-muted-foreground">
            {conversations.length} thread{conversations.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {isLoading ? (
          <div className="space-y-2 p-1">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-20 w-full rounded-lg" />
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs text-rose-700">
            <p className="mb-2 font-medium">Failed to load conversations.</p>
            <Button size="sm" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          </div>
        ) : conversations.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
            <Inbox className="h-6 w-6 text-muted-foreground/60" aria-hidden="true" />
            <p className="font-medium text-foreground">No conversations in this queue</p>
          </div>
        ) : (
          conversations.map((c) => {
            const active = c.id === selectedConversationId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectConversation(c.id)}
                className={cn(
                  'w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer',
                  active
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border/50 bg-card hover:bg-muted/40',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {c.customerDisplayName}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {c.unreadCount > 0 ? (
                      <Badge tone="info" className="px-1.5 py-0 text-[10px] tabular-nums">
                        {c.unreadCount}
                      </Badge>
                    ) : null}
                    <span className="text-[10px] tabular-nums text-muted-foreground">
                      {formatShortAge(c.lastMessageAt)}
                    </span>
                  </div>
                </div>

                <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">
                  {c.lastMessagePreview || 'No messages yet'}
                </p>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <ChannelBadge channel={c.channel} compact />
                    <StatusBadge status={c.status} className="px-1.5 py-0 text-[10px]" />
                  </div>
                  <span className="truncate text-[10px] text-muted-foreground">
                    {c.assignedUserName ?? 'Unassigned'}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
