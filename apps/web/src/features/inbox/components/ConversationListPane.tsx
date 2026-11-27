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
  SelectField,
  Skeleton,
  StatusBadge,
  ToggleGroup,
  ToggleGroupItem,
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
  currentPage?: number;
  totalPages?: number;
  totalThreads?: number;
  onPageChange?: (page: number) => void;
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
  currentPage,
  totalPages,
  totalThreads,
  onPageChange,
}: ConversationListPaneProps) {
  const threadCount = totalThreads ?? conversations.length;
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-border/35 bg-card">
      <div className="space-y-2 border-b border-border/35 p-3">
        <ToggleGroup
          type="single"
          aria-label="Conversation queue filter"
          value={queue}
          onValueChange={(val) => {
            if (val) onQueueChange(val as ConversationPresetQueue);
          }}
          className={cn('grid w-full', canViewUnassigned ? 'grid-cols-3' : 'grid-cols-2')}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="assigned">Assigned</ToggleGroupItem>
          {canViewUnassigned ? <ToggleGroupItem value="unassigned">Unassigned</ToggleGroupItem> : null}
        </ToggleGroup>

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
          <SelectField
            size="sm"
            aria-label="Filter channel"
            placeholder="Channel"
            value={channelFilter}
            onValueChange={onChannelFilterChange}
            triggerClassName="h-7 px-2 text-[11px]"
            options={[
              { value: 'ALL', label: 'Channels' },
              ...(['MESSENGER', 'INSTAGRAM', 'WHATSAPP', 'WEBSITE_CHAT'] as ChannelType[]).map((c) => ({
                value: c,
                label: c,
              })),
            ]}
          />

          <SelectField
            size="sm"
            aria-label="Filter status"
            placeholder="Status"
            value={statusFilter}
            onValueChange={onStatusFilterChange}
            triggerClassName="h-7 px-2 text-[11px]"
            options={[
              { value: 'ALL', label: 'Status' },
              ...(['OPEN', 'PENDING', 'RESOLVED', 'ARCHIVED', 'SPAM'] as ConversationStatus[]).map((s) => ({
                value: s,
                label: s,
              })),
            ]}
          />

          <SelectField
            size="sm"
            aria-label="Filter priority"
            placeholder="Priority"
            value={priorityFilter}
            onValueChange={onPriorityFilterChange}
            triggerClassName="h-7 px-2 text-[11px]"
            options={[
              { value: 'ALL', label: 'Priority' },
              ...(['URGENT', 'HIGH', 'NORMAL', 'LOW'] as PriorityLevel[]).map((p) => ({
                value: p,
                label: p,
              })),
            ]}
          />
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <Button
            type="button"
            size="sm"
            variant={unreadOnly ? 'secondary' : 'ghost'}
            aria-pressed={unreadOnly}
            onClick={() => onUnreadOnlyChange(!unreadOnly)}
            className={cn(
              'h-6 rounded-lg px-2 text-[11px]',
              unreadOnly
                ? 'bg-primary/10 text-primary hover:bg-primary/15'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {unreadOnly ? 'Unread Only ✓' : 'Unread Only'}
          </Button>
          <span className="tabular-nums text-muted-foreground">
            {threadCount} thread{threadCount === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {isLoading ? (
          <div className="space-y-2 p-1">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-20 w-full rounded-xl" />
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-xl bg-rose-50/80 p-3 text-center text-xs text-rose-700">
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
              <Button
                key={c.id}
                type="button"
                variant="ghost"
                onClick={() => onSelectConversation(c.id)}
                className={cn(
                  'h-auto w-full flex-col items-stretch justify-start gap-0 rounded-xl border p-2.5 text-left font-normal whitespace-normal transition-colors',
                  active
                    ? 'border-primary/40 bg-primary/8 hover:bg-primary/10'
                    : 'border-border/35 bg-card hover:bg-muted/45',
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
              </Button>
            );
          })
        )}
      </div>

      {onPageChange && currentPage && totalPages && totalPages > 1 ? (
        <div className="flex items-center justify-between border-t border-border/35 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          >
            Prev
          </Button>
          <span className="tabular-nums">
            Page {currentPage} of {totalPages}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}
