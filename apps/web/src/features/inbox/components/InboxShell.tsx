'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  ConversationPresetQueue,
  MessageDto,
  PermissionKey,
} from '@operix/contracts';
import { PageHeader, Skeleton } from '@operix/ui';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useGetAssignableAgentsQuery,
  useGetConversationDetailQuery,
  useGetConversationMessagesQuery,
  useGetConversationNotesQuery,
  useGetConversationsQuery,
  useRetryMessageMutation,
} from '../api/inbox.api';
import { useInboxSocket } from '../hooks/useInboxSocket';
import { ChannelBadge } from './ChannelIcon';
import { ComposerPane } from './ComposerPane';
import { ConversationListPane } from './ConversationListPane';
import { CustomerContextRail } from './CustomerContextRail';
import { MessageTimelinePane } from './MessageTimelinePane';

interface InboxShellProps {
  initialQueue?: ConversationPresetQueue;
  initialConversationId?: string;
}

export function InboxShell({
  initialQueue = 'all',
  initialConversationId,
}: InboxShellProps) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  useEffect(() => {
    if (!activeTenantId && me?.tenants[0]?.id) {
      dispatch(setActiveTenantId(me.tenants[0].id));
    }
  }, [activeTenantId, me?.tenants, dispatch]);

  const permSet = useMemo(
    () => new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key)),
    [me?.permissions],
  );

  const canAssign = permSet.has('inbox.conversations.assign');
  const canResolve = permSet.has('inbox.conversations.resolve');
  const canSend = permSet.has('inbox.messages.send');
  const canReadNotes = Boolean(me?.user.isPlatformStaff) && permSet.has('inbox.internal_notes.read');
  const canCreateNotes =
    Boolean(me?.user.isPlatformStaff) && permSet.has('inbox.internal_notes.create');
  const canManageSavedReplies = permSet.has('inbox.saved_replies.manage');

  const [queue, setQueue] = useState<ConversationPresetQueue>(initialQueue);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(
    initialConversationId ?? null,
  );
  const [mobileTab, setMobileTab] = useState<'threads' | 'chat' | 'context'>(
    initialConversationId ? 'chat' : 'threads',
  );

  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const [olderMessages, setOlderMessages] = useState<MessageDto[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const convosQuery = useGetConversationsQuery(
    {
      tenantId: resolvedTenantId,
      queue,
      page: 1,
      limit: 50,
      channel: channelFilter === 'ALL' ? undefined : (channelFilter as never),
      status: statusFilter === 'ALL' ? undefined : (statusFilter as never),
      priority: priorityFilter === 'ALL' ? undefined : (priorityFilter as never),
      unreadOnly: unreadOnly || undefined,
      search: search.trim() || undefined,
    },
    { skip: !resolvedTenantId },
  );

  const conversations = convosQuery.data?.data ?? [];

  useEffect(() => {
    if (!selectedConversationId && conversations.length > 0 && !initialConversationId) {
      setSelectedConversationId(conversations[0]!.id);
    }
  }, [conversations, selectedConversationId, initialConversationId]);

  useEffect(() => {
    setOlderMessages([]);
    setOlderCursor(null);
  }, [selectedConversationId]);

  const detailQuery = useGetConversationDetailQuery(selectedConversationId ?? '', {
    skip: !selectedConversationId || !resolvedTenantId,
  });

  const messagesQuery = useGetConversationMessagesQuery(
    { conversationId: selectedConversationId ?? '', limit: 40 },
    { skip: !selectedConversationId || !resolvedTenantId },
  );

  const notesQuery = useGetConversationNotesQuery(
    { conversationId: selectedConversationId ?? '', page: 1, limit: 50 },
    { skip: !selectedConversationId || !canReadNotes || !resolvedTenantId },
  );

  const agentsQuery = useGetAssignableAgentsQuery(
    { tenantId: resolvedTenantId },
    { skip: !permSet.has('inbox.conversations.read') || !resolvedTenantId },
  );

  const [retryMessage, retryState] = useRetryMessageMutation();

  const { connected: socketConnected } = useInboxSocket({
    tenantId: resolvedTenantId,
    conversationId: selectedConversationId,
    enabled: Boolean(me && resolvedTenantId && permSet.has('inbox.conversations.read')),
  });

  const handleQueueChange = useCallback(
    (nextQueue: ConversationPresetQueue) => {
      setQueue(nextQueue);
      if (initialConversationId) {
        router.push(`/app/inbox/${nextQueue}`);
      }
    },
    [initialConversationId, router],
  );

  const handleSelectConversation = useCallback((id: string) => {
    setSelectedConversationId(id);
    setMobileTab('chat');
  }, []);

  const latestMessages = messagesQuery.data?.data ?? [];
  const mergedMessages = useMemo(() => {
    const map = new Map<string, MessageDto>();
    for (const m of olderMessages) map.set(m.id, m);
    for (const m of latestMessages) map.set(m.id, m);
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
    );
  }, [olderMessages, latestMessages]);

  const paginationMeta = messagesQuery.data?.meta?.pagination;
  const activeNextCursor =
    olderCursor ??
    (paginationMeta?.type === 'cursor' && paginationMeta.hasMore ? paginationMeta.nextCursor : null);

  const handleLoadOlder = async () => {
    if (!selectedConversationId || !activeNextCursor || loadingOlder) {
      return;
    }
    setLoadingOlder(true);
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';
      const activeTenant = resolvedTenantId;
      const res = await fetch(
        `${apiUrl}/conversations/${encodeURIComponent(selectedConversationId)}/messages?limit=40&cursor=${encodeURIComponent(activeNextCursor)}`,
        {
          credentials: 'include',
          headers: activeTenant ? { 'X-Tenant-Id': activeTenant } : undefined,
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          data: MessageDto[];
          meta: { pagination: { nextCursor: string | null; hasMore: boolean } };
        };
        setOlderMessages((prev) => [...json.data, ...prev]);
        setOlderCursor(json.meta.pagination.hasMore ? json.meta.pagination.nextCursor : null);
      }
    } finally {
      setLoadingOlder(false);
    }
  };

  const detail = detailQuery.data?.data;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeader title="Unified Inbox" />
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              socketConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-border/60 bg-muted text-muted-foreground'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socketConnected ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {socketConnected ? 'Realtime Connected' : 'Connecting...'}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-muted/50 p-1 lg:hidden">
        {(['threads', 'chat', 'context'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setMobileTab(tab)}
            className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
              mobileTab === tab
                ? 'border border-border/60 bg-card text-foreground'
                : 'text-muted-foreground'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[310px_minmax(0,1fr)_290px] xl:grid-cols-[340px_minmax(0,1fr)_310px]">
        <div className={`min-h-0 ${mobileTab === 'threads' ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'}`}>
          <ConversationListPane
            queue={queue}
            onQueueChange={handleQueueChange}
            canViewUnassigned={canAssign}
            conversations={conversations}
            selectedConversationId={selectedConversationId}
            onSelectConversation={handleSelectConversation}
            isLoading={convosQuery.isLoading}
            isError={convosQuery.isError}
            onRetry={() => void convosQuery.refetch()}
            search={search}
            onSearchChange={setSearch}
            channelFilter={channelFilter}
            onChannelFilterChange={setChannelFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            priorityFilter={priorityFilter}
            onPriorityFilterChange={setPriorityFilter}
            unreadOnly={unreadOnly}
            onUnreadOnlyChange={setUnreadOnly}
          />
        </div>

        <div className={`min-h-0 overflow-hidden rounded-xl border border-border/60 bg-card ${mobileTab === 'chat' ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'}`}>
          {!selectedConversationId ? (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
              Select a conversation from the left queue to start replying.
            </div>
          ) : detailQuery.isLoading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
          ) : !detail ? (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
              Conversation details could not be loaded.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <ChannelBadge channel={detail.channel} />
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {detail.customerDisplayName}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {detail.channelDisplayName} · Thread {detail.externalThreadId}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {detail.assignedUserName ? `Assigned: ${detail.assignedUserName}` : 'Unassigned'}
                </span>
              </div>

              <MessageTimelinePane
                messages={mergedMessages}
                notes={notesQuery.data?.data ?? []}
                canViewNotes={canReadNotes}
                isLoading={messagesQuery.isLoading}
                hasMoreOlder={Boolean(activeNextCursor)}
                isLoadingOlder={loadingOlder}
                onLoadOlder={() => void handleLoadOlder()}
                onRetryMessage={(messageId) =>
                  void retryMessage({ conversationId: detail.id, messageId })
                }
                isRetryingMessage={retryState.isLoading}
              />

              <ComposerPane
                conversation={detail}
                canSendMessage={canSend}
                canCreateNote={canCreateNotes}
                canManageSavedReplies={canManageSavedReplies}
                isPlatformStaff={Boolean(me?.user.isPlatformStaff)}
              />
            </>
          )}
        </div>

        <div className={`min-h-0 ${mobileTab === 'context' ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'}`}>
          {detail ? (
            <CustomerContextRail
              conversation={detail}
              agents={agentsQuery.data?.data ?? []}
              canAssign={canAssign}
              canResolve={canResolve}
              canCreateOrder={permSet.has('orders.create')}
              tenantId={resolvedTenantId}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl border border-border/60 bg-card p-4 text-center text-xs text-muted-foreground">
              Customer profile & tags load here when a conversation is selected.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
