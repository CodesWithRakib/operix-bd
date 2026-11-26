'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  ConversationPresetQueue,
  MessageDto,
  PermissionKey,
} from '@operix/contracts';
import { EyeOff, MessageSquareDot } from 'lucide-react';
import { Button, Card, CardContent, PageHeader, Skeleton } from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useGetConversationDetailQuery,
  useGetConversationMessagesQuery,
  useGetConversationsQuery,
  useRetryMessageMutation,
} from '../../inbox/api/inbox.api';
import { ChannelBadge } from '../../inbox/components/ChannelIcon';
import { ComposerPane } from '../../inbox/components/ComposerPane';
import { ConversationListPane } from '../../inbox/components/ConversationListPane';
import { MessageTimelinePane } from '../../inbox/components/MessageTimelinePane';
import { useInboxSocket } from '../../inbox/hooks/useInboxSocket';

interface PortalInboxViewProps {
  initialConversationId?: string;
}

export function PortalInboxView({ initialConversationId }: PortalInboxViewProps) {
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
  const canRead = permSet.has('inbox.conversations.read');
  const canSend = permSet.has('inbox.messages.send');

  const [queue, setQueue] = useState<ConversationPresetQueue>('all');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(
    initialConversationId ?? null,
  );
  const [mobileTab, setMobileTab] = useState<'threads' | 'chat'>(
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
      limit: 40,
      channel: channelFilter === 'ALL' ? undefined : (channelFilter as never),
      status: statusFilter === 'ALL' ? undefined : (statusFilter as never),
      priority: priorityFilter === 'ALL' ? undefined : (priorityFilter as never),
      unreadOnly: unreadOnly || undefined,
      search: search.trim() || undefined,
    },
    { skip: !resolvedTenantId || !canRead },
  );

  const convosErr = parseRtkError(convosQuery.error);
  const isInboxHidden = convosErr?.status === 403;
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
    skip: !selectedConversationId || !resolvedTenantId || isInboxHidden || !canRead,
  });

  const messagesQuery = useGetConversationMessagesQuery(
    { conversationId: selectedConversationId ?? '', limit: 40 },
    { skip: !selectedConversationId || !resolvedTenantId || isInboxHidden || !canRead },
  );

  const [retryMessage, retryState] = useRetryMessageMutation();

  const { connected: socketConnected } = useInboxSocket({
    tenantId: resolvedTenantId,
    conversationId: selectedConversationId,
    enabled: Boolean(me && resolvedTenantId && canRead && !isInboxHidden),
  });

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
      const res = await fetch(
        `${apiUrl}/conversations/${encodeURIComponent(selectedConversationId)}/messages?limit=40&cursor=${encodeURIComponent(activeNextCursor)}`,
        {
          credentials: 'include',
          headers: resolvedTenantId ? { 'X-Tenant-Id': resolvedTenantId } : undefined,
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

  if (isInboxHidden) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Customer Inbox"
          description="Live customer conversations across connected Facebook, Instagram, WhatsApp, and Web Chat channels."
        />
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <EyeOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                Customer Inbox View Disabled
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                Your organization administrator has disabled direct customer conversation visibility in the Seller Portal (`portalShowConversations = false`).
              </p>
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link href="/portal/settings/business">Review Portal Visibility Settings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const detail = detailQuery.data?.data;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeader
          title="Customer Inbox"
          description="Customer-facing conversations only — internal operations notes stay strictly hidden."
        />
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
        {(['threads', 'chat'] as const).map((tab) => (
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

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className={`min-h-0 ${mobileTab === 'threads' ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'}`}>
          <ConversationListPane
            queue={queue}
            onQueueChange={(next) => setQueue(next)}
            canViewUnassigned={false}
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
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
              <MessageSquareDot className="h-6 w-6 text-muted-foreground/70" aria-hidden="true" />
              <span>Select a customer thread on the left to inspect messages.</span>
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
                      {detail.channelDisplayName} · {detail.status}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {detail.assignedUserName ? `Handled by ${detail.assignedUserName}` : 'Queue'}
                </span>
              </div>

              <MessageTimelinePane
                messages={mergedMessages}
                notes={[]}
                canViewNotes={false}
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
                canCreateNote={false}
                canManageSavedReplies={false}
                isPlatformStaff={false}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
