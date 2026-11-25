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
import { useIssueWsTicketMutation } from '../api/inbox.api';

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

  useEffect(() => {
    if (!enabled || !activeTenantId) {
      setConnected(false);
      return;
    }

    let cancelled = false;

    const connectSocket = async () => {
      try {
        const res = await issueWsTicket({ tenantId: activeTenantId }).unwrap();
        if (cancelled) {
          return;
        }

        const socket = io(`${WS_BASE_URL}${REALTIME_NAMESPACE}`, {
          auth: { ticket: res.data.ticket, tenantId: activeTenantId },
          transports: ['websocket', 'polling'],
          withCredentials: true,
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          if (!cancelled) {
            setConnected(true);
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

    void connectSocket();

    return () => {
      cancelled = true;
      setConnected(false);
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [activeTenantId, enabled, dispatch, issueWsTicket, conversationId]);

  return { connected };
}
