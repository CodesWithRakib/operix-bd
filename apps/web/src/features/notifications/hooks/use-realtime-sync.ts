'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type NotificationRealtimePayload,
} from '@operix/contracts';
import { io, type Socket } from 'socket.io-client';
import { useAppDispatch } from '../../../store/hooks';
import { useIssueWsTicketMutation } from '../../inbox/api/inbox.api';
import { notificationsApi } from '../api/notifications.api';

export function resolveWsBaseUrl(): string {
  return process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:4000';
}

/**
 * Pure helper to determine whether a socket connect event represents a reconnect
 * requiring missed-delta synchronization via `updatedAfter`.
 */
export function computeReconnectSyncTimestamp(params: {
  hasConnectedOnce: boolean;
  lastSyncedIso: string | null;
  now?: Date;
}): { isReconnect: boolean; updatedAfter: string | null; nextSyncedIso: string } {
  const nowIso = (params.now ?? new Date()).toISOString();
  if (!params.hasConnectedOnce) {
    return {
      isReconnect: false,
      updatedAfter: null,
      nextSyncedIso: params.lastSyncedIso ?? nowIso,
    };
  }
  return {
    isReconnect: true,
    updatedAfter: params.lastSyncedIso ?? nowIso,
    nextSyncedIso: nowIso,
  };
}

/**
 * Re-usable reconnect catch-up hook (`updatedAfter` delta sync).
 * Fires `onSync(updatedAfter)` only when a socket reconnects after a drop.
 */
export function useRealtimeReconnectSync(options: {
  connected: boolean;
  onSync: (updatedAfter: string) => void | Promise<void>;
}) {
  const hasConnectedOnceRef = useRef(false);
  const wasDisconnectedRef = useRef(false);
  const lastSyncedIsoRef = useRef<string | null>(null);
  const onSyncRef = useRef(options.onSync);
  onSyncRef.current = options.onSync;

  useEffect(() => {
    if (!options.connected) {
      if (hasConnectedOnceRef.current) {
        wasDisconnectedRef.current = true;
      }
      return;
    }

    const plan = computeReconnectSyncTimestamp({
      hasConnectedOnce: hasConnectedOnceRef.current && wasDisconnectedRef.current,
      lastSyncedIso: lastSyncedIsoRef.current,
    });
    hasConnectedOnceRef.current = true;
    wasDisconnectedRef.current = false;
    lastSyncedIsoRef.current = plan.nextSyncedIso;

    if (plan.isReconnect && plan.updatedAfter) {
      void onSyncRef.current(plan.updatedAfter);
    }
  }, [options.connected]);

  const markSynced = useCallback((iso?: string) => {
    lastSyncedIsoRef.current = iso ?? new Date().toISOString();
  }, []);

  const getLastSyncedIso = useCallback(() => lastSyncedIsoRef.current, []);

  return {
    markSynced,
    getLastSyncedIso,
  };
}

export function useNotificationsSocket(options: {
  tenantId?: string;
  enabled: boolean;
  onNotificationCreated?: (payload: NotificationRealtimePayload) => void;
}) {
  const dispatch = useAppDispatch();
  const [issueWsTicket] = useIssueWsTicketMutation();
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const callbackRef = useRef(options.onNotificationCreated);
  callbackRef.current = options.onNotificationCreated;

  const { markSynced } = useRealtimeReconnectSync({
    connected,
    onSync: async (updatedAfter) => {
      try {
        await dispatch(
          notificationsApi.endpoints.getNotifications.initiate(
            { tenantId: options.tenantId, updatedAfter, limit: 50 },
            { forceRefetch: true },
          ),
        );
      } finally {
        dispatch(notificationsApi.util.invalidateTags(['Notifications']));
      }
    },
  });

  useEffect(() => {
    if (!options.enabled) {
      setConnected(false);
      return;
    }

    let disposed = false;
    const socket = io(`${resolveWsBaseUrl()}${REALTIME_NAMESPACE}`, {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      auth: (cb) => {
        void issueWsTicket(options.tenantId ? { tenantId: options.tenantId } : undefined)
          .unwrap()
          .then((res) => {
            cb({
              ticket: res.data.ticket,
              ...(options.tenantId ? { tenantId: options.tenantId } : {}),
            });
          })
          .catch(() => {
            cb({});
          });
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      if (disposed) return;
      setConnected(true);
      socket.emit('notifications.join');
    });

    socket.on('disconnect', () => {
      if (!disposed) {
        setConnected(false);
      }
    });

    socket.on('connect_error', () => {
      if (!disposed) {
        setConnected(false);
      }
    });

    socket.on(
      REALTIME_EVENTS.NOTIFICATIONS_CREATED,
      (payload: NotificationRealtimePayload) => {
        markSynced(payload.notification?.createdAt);
        dispatch(notificationsApi.util.invalidateTags(['Notifications']));
        callbackRef.current?.(payload);
      },
    );

    return () => {
      disposed = true;
      setConnected(false);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [options.enabled, options.tenantId, dispatch, issueWsTicket, markSynced]);

  return { connected };
}
