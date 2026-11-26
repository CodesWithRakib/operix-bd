'use client';

import { useEffect, useRef, useState } from 'react';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type InboxConversationAssignedRealtimePayload,
  type InboxMessageRealtimePayload,
  type InboxMessageStatusRealtimePayload,
} from '@operix/contracts';
import { io, type Socket } from 'socket.io-client';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { apiSlice } from '../../../store/api-slice';
import { useRealtimeReconnectSync } from '../../notifications/hooks/use-realtime-sync';
import { inboxApi, useIssueWsTicketMutation } from '../api/inbox.api';

const WS_BASE_URL = (
  process.env.NEXT_PUBLIC_WS_URL ??
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/api\/v1\/?$/, '') ??
  'http://localhost:4000'
).replace(/\/+$/, '');

interface UseInboxSocketOptions {
  tenantId?: string | null;
  conversationId?: string | null;
  enabled: boolean;
  onStatusChanged?: (payload: InboxMessageStatusRealtimePayload) => void;
  onMessageReceived?: (payload: InboxMessageRealtimePayload) => void;
}

export function useInboxSocket({
  tenantId,
  conversationId,
  enabled,
  onStatusChanged,
  onMessageReceived,
}: UseInboxSocketOptions) {
  const dispatch = useAppDispatch();
  const reduxTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const activeTenantId = tenantId ?? reduxTenantId;
  const [issueWsTicket] = useIssueWsTicketMutation();
  const [connected, setConnected] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const statusCallbackRef = useRef(onStatusChanged);
  const messageCallbackRef = useRef(onMessageReceived);
  statusCallbackRef.current = onStatusChanged;
  messageCallbackRef.current = onMessageReceived;

  const { markSynced } = useRealtimeReconnectSync({
    connected,
    onSync: async (updatedAfter) => {
      if (!activeTenantId) return;
      try {
        await dispatch(
          inboxApi.endpoints.getConversations.initiate(
            { tenantId: activeTenantId, updatedAfter, limit: 50 },
            { forceRefetch: true },
          ),
        );
      } finally {
        dispatch(apiSlice.util.invalidateTags(['Inbox']));
      }
    },
  });

  useEffect(() => {
    if (!enabled || !activeTenantId) {
      setConnected(false);
      return;
    }

    let cancelled = false;

    const connectSocket = () => {
      try {
        const socket = io(`${WS_BASE_URL}${REALTIME_NAMESPACE}`, {
          auth: (cb) => {
            void issueWsTicket({ tenantId: activeTenantId })
              .unwrap()
              .then((res) => {
                cb({ ticket: res.data.ticket, tenantId: activeTenantId });
              })
              .catch(() => {
                cb({});
              });
          },
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 15000,
          transports: ['websocket', 'polling'],
          withCredentials: true,
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          if (!cancelled) {
            setConnected(true);
            markSynced();
            if (conversationId) {
              socket.emit(REALTIME_EVENTS.JOIN_CONVERSATION, {
                tenantId: activeTenantId,
                conversationId,
              });
            }
          }
        });

        socket.on('disconnect', () => {
          if (!cancelled) {
            setConnected(false);
          }
        });

        socket.on(
          REALTIME_EVENTS.MESSAGE_RECEIVED,
          (payload: InboxMessageRealtimePayload) => {
            messageCallbackRef.current?.(payload);
            dispatch(
              apiSlice.util.invalidateTags([
                'Inbox',
                { type: 'Inbox', id: payload.conversationId },
                { type: 'Inbox', id: `msgs-${payload.conversationId}` },
              ]),
            );
          },
        );

        socket.on(
          REALTIME_EVENTS.MESSAGE_STATUS_CHANGED,
          (payload: InboxMessageStatusRealtimePayload) => {
            statusCallbackRef.current?.(payload);
            dispatch(
              apiSlice.util.invalidateTags([
                { type: 'Inbox', id: `msgs-${payload.conversationId}` },
              ]),
            );
          },
        );

        socket.on(
          REALTIME_EVENTS.CONVERSATION_ASSIGNED,
          (payload: InboxConversationAssignedRealtimePayload) => {
            dispatch(
              apiSlice.util.invalidateTags([
                'Inbox',
                { type: 'Inbox', id: payload.conversationId },
              ]),
            );
          },
        );

        socket.on(
          REALTIME_EVENTS.CONVERSATION_UPDATED,
          (payload: { tenantId: string; conversationId: string }) => {
            dispatch(
              apiSlice.util.invalidateTags([
                'Inbox',
                { type: 'Inbox', id: payload.conversationId },
              ]),
            );
          },
        );
      } catch {
        if (!cancelled) {
          setConnected(false);
        }
      }
    };

    connectSocket();

    return () => {
      cancelled = true;
      setConnected(false);
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [activeTenantId, enabled, dispatch, issueWsTicket, conversationId, markSynced]);

  return { connected };
}
