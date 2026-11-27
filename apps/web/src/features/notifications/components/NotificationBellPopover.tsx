'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, Sparkles, Wifi, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { NotificationDto } from '@operix/contracts';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetNotificationsQuery,
  useGetUnreadCountQuery,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
} from '../api/notifications.api';
import { useNotificationsSocket } from '../hooks/use-realtime-sync';

function severityTone(severity: NotificationDto['severity']): 'danger' | 'warning' | 'info' | 'neutral' {
  switch (severity) {
    case 'CRITICAL':
      return 'danger';
    case 'HIGH':
      return 'warning';
    case 'NORMAL':
      return 'info';
    default:
      return 'neutral';
  }
}

export function NotificationBellPopover({ isPortal = false }: { isPortal?: boolean }) {
  const t = useTranslations('notifications');
  const { data: meRes } = useGetMeQuery();
  const me = meRes?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? undefined;
  const canRead = Boolean(
    me?.permissions.some((p) => p.key === 'notifications.read') && !me.mfaEnrollmentRequired,
  );

  const [open, setOpen] = useState(false);

  const { connected } = useNotificationsSocket({
    tenantId: resolvedTenantId,
    enabled: Boolean(me && canRead),
  });

  const unreadQuery = useGetUnreadCountQuery(
    resolvedTenantId ? { tenantId: resolvedTenantId } : undefined,
    { skip: !me || !canRead },
  );

  const listQuery = useGetNotificationsQuery(
    { tenantId: resolvedTenantId, limit: 8 },
    { skip: !me || !canRead || !open },
  );

  const [markRead] = useMarkNotificationReadMutation();
  const [markAllRead, markAllState] = useMarkAllNotificationsReadMutation();

  if (!canRead) {
    return null;
  }

  const unreadCount = unreadQuery.data?.data.unreadCount ?? 0;
  const items = listQuery.data?.data ?? [];
  const centerHref = isPortal ? '/portal/notifications' : '/app/notifications';
  const prefsHref = isPortal ? '/portal/settings/notifications' : '/app/settings/notifications';

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <div className="relative inline-flex">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('bellAriaLabel', { count: unreadCount })}
            data-testid="notification-bell-trigger"
            className="h-8 w-8 rounded-lg bg-card hover:bg-card/80"
          >
            <Bell className="h-4 w-4 text-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        {unreadCount > 0 ? (
          <span
            data-testid="notification-bell-badge"
            aria-hidden="true"
            className="pointer-events-none absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-none text-white tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </div>

      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex items-center gap-1.5">
            <DropdownMenuLabel className="p-0 text-xs font-semibold text-foreground">
              {t('bellTitle')}
            </DropdownMenuLabel>
            <span
              title={connected ? t('socketLive') : t('socketReconnecting')}
              className="inline-flex items-center gap-1 text-[10px] text-muted-foreground"
            >
              {connected ? (
                <Wifi className="h-3 w-3 text-emerald-600" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3 w-3 text-amber-600" aria-hidden="true" />
              )}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px]"
            disabled={unreadCount === 0 || markAllState.isLoading}
            onClick={() => {
              void markAllRead(resolvedTenantId ? { tenantId: resolvedTenantId } : undefined);
            }}
            data-testid="notification-mark-all-read"
          >
            <CheckCheck className="mr-1 h-3 w-3" aria-hidden="true" />
            {t('markAllRead')}
          </Button>
        </div>

        <DropdownMenuSeparator className="my-0" />

        <div className="max-h-72 divide-y divide-border/40 overflow-y-auto">
          {listQuery.isLoading ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              {t('loading')}
            </div>
          ) : items.length === 0 || (unreadCount === 0 && items.every((i) => i.readAt !== null)) ? (
            <div className="flex flex-col items-center gap-1.5 px-3 py-6 text-center">
              <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <p className="text-xs font-medium text-foreground">{t('allCaughtUp')}</p>
              <p className="text-[11px] text-muted-foreground">{t('noUnreadSubtitle')}</p>
            </div>
          ) : (
            items.map((item) => {
              const isUnread = item.readAt === null;
              return (
                <div
                  key={item.id}
                  className={`px-3 py-2 text-xs transition-colors ${
                    isUnread ? 'bg-primary/[0.04]' : 'bg-transparent opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <Badge tone={severityTone(item.severity)} className="px-1.5 py-0 text-[10px]">
                          {item.category}
                        </Badge>
                        {isUnread ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                        ) : null}
                      </div>
                      <p className="truncate font-medium text-foreground">{item.title}</p>
                      <p className="line-clamp-2 text-[11px] text-muted-foreground">{item.body}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {formatDhakaDateTime(item.createdAt)}
                      </p>
                    </div>
                    {isUnread ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          void markRead({ id: item.id, tenantId: resolvedTenantId });
                        }}
                      >
                        {t('markReadShort')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <DropdownMenuSeparator className="my-0" />

        <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
          <Link
            href={centerHref}
            onClick={() => setOpen(false)}
            className="font-medium text-primary hover:underline"
          >
            {t('viewAllLink')}
          </Link>
          <Link
            href={prefsHref}
            onClick={() => setOpen(false)}
            className="text-muted-foreground hover:text-foreground hover:underline"
          >
            {t('preferencesLink')}
          </Link>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
