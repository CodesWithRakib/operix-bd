'use client';

import { useEffect, useRef, useState } from 'react';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type RbacUpdatedRealtimePayload,
} from '@operix/contracts';
import { io, type Socket } from 'socket.io-client';
import { apiSlice } from '../../../store/api-slice';
import { useAppDispatch } from '../../../store/hooks';
import { useIssueWsTicketMutation } from '../../inbox/api/inbox.api';
import { resolveWsBaseUrl } from '../../notifications/hooks/use-realtime-sync';

interface UseWorkspaceRealtimeRbacOptions {
  enabled: boolean;
  userId?: string;
  mfaEnrollmentRequired?: boolean;
  onRbacUpdated?: (payload: RbacUpdatedRealtimePayload) => void;
}

export function useWorkspaceRealtimeRbac({
  enabled,
  userId,
  mfaEnrollmentRequired,
  onRbacUpdated,
}: UseWorkspaceRealtimeRbacOptions) {
  const dispatch = useAppDispatch();
  const [issueWsTicket] = useIssueWsTicketMutation();
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const callbackRef = useRef(onRbacUpdated);
  callbackRef.current = onRbacUpdated;

  useEffect(() => {
    if (!enabled || !userId || mfaEnrollmentRequired) {
      setConnected(false);
      return;
    }

    let disposed = false;

    const socket = io(`${resolveWsBaseUrl()}${REALTIME_NAMESPACE}`, {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 15000,
      auth: (cb) => {
        void issueWsTicket()
          .unwrap()
          .then((res) => {
            cb({ ticket: res.data.ticket });
          })
          .catch(() => {
            cb({});
          });
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      if (!disposed) {
        setConnected(true);
      }
    });

    socket.on('disconnect', () => {
      if (!disposed) {
        setConnected(false);
      }
    });

    socket.on(REALTIME_EVENTS.RBAC_UPDATED, (payload: RbacUpdatedRealtimePayload) => {
      if (disposed) return;
      dispatch(
        apiSlice.util.invalidateTags([
          'Me',
          'Rbac',
          'AdminUsers',
          'PortalMembers',
          'Employees',
          'Clients',
          'AuditLogs',
        ]),
      );
      void dispatch(
        apiSlice.endpoints.getMe.initiate(undefined, { forceRefetch: true }),
      );
      callbackRef.current?.(payload);
    });

    socket.on(REALTIME_EVENTS.NOTIFICATIONS_CREATED, () => {
      if (!disposed) {
        dispatch(apiSlice.util.invalidateTags(['Notifications']));
      }
    });

    return () => {
      disposed = true;
      setConnected(false);
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [enabled, userId, mfaEnrollmentRequired, dispatch, issueWsTicket]);

  return { connected };
}
