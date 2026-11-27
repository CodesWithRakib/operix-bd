'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, RefreshCw, Settings2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  NotificationCategorySchema,
  type NotificationDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  PaginationBar,
  SelectField,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetNotificationDeliveriesQuery,
  useGetNotificationsQuery,
  useGetUnreadCountQuery,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
} from '../api/notifications.api';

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

export function NotificationsCenterView({ isPortal = false }: { isPortal?: boolean }) {
  const t = useTranslations('notifications');
  const { data: meRes } = useGetMeQuery();
  const me = meRes?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? undefined;
  const canRead = Boolean(me?.permissions.some((p) => p.key === 'notifications.read'));

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [deliveriesPage, setDeliveriesPage] = useState(1);
  const [selectedNotificationId, setSelectedNotificationId] = useState<string | null>(null);

  const unreadQuery = useGetUnreadCountQuery(
    resolvedTenantId ? { tenantId: resolvedTenantId } : undefined,
    { skip: !me || !canRead },
  );

  const listQuery = useGetNotificationsQuery(
    {
      tenantId: resolvedTenantId,
      limit: 25,
      ...(cursor ? { cursor } : {}),
      ...(categoryFilter !== 'ALL' ? { category: categoryFilter } : {}),
      ...(readFilter === 'UNREAD' ? { unreadOnly: true } : {}),
    },
    { skip: !me || !canRead },
  );

  const deliveriesQuery = useGetNotificationDeliveriesQuery(
    {
      tenantId: resolvedTenantId,
      page: deliveriesPage,
      limit: 15,
      ...(selectedNotificationId ? { notificationId: selectedNotificationId } : {}),
    },
    { skip: !me || !canRead },
  );

  const [markRead] = useMarkNotificationReadMutation();
  const [markAllRead, markAllState] = useMarkAllNotificationsReadMutation();

  const items = listQuery.data?.data ?? [];
  const pagination = listQuery.data?.meta?.pagination;
  const deliveriesPagination = deliveriesQuery.data?.meta?.pagination;
  const nextCursor = pagination?.type === 'cursor' && pagination.hasMore ? pagination.nextCursor : null;
  const unreadCount = unreadQuery.data?.data.unreadCount ?? 0;
  const parsedErr = parseRtkError(listQuery.error);

  const prefsHref = isPortal ? '/portal/settings/notifications' : '/app/settings/notifications';

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('centerTitle')}
        description={t('centerSubtitle')}
        actions={
          <>
            <Badge tone={unreadCount > 0 ? 'warning' : 'success'}>
              {unreadCount > 0 ? t('unreadBadge', { count: unreadCount }) : t('allCaughtUp')}
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCursor(undefined);
                void listQuery.refetch();
                void deliveriesQuery.refetch();
              }}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t('refresh')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={unreadCount === 0 || markAllState.isLoading}
              onClick={() => {
                void markAllRead(resolvedTenantId ? { tenantId: resolvedTenantId } : undefined);
              }}
            >
              <CheckCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t('markAllRead')}
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={prefsHref}>
                <Settings2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {t('preferencesLink')}
              </Link>
            </Button>
          </>
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <div className="w-44">
            <SelectField
              size="sm"
              aria-label={t('filterCategory')}
              placeholder={t('filterCategory')}
              value={categoryFilter}
              onValueChange={(v) => {
                setCursor(undefined);
                setCategoryFilter(v);
              }}
              options={[
                { value: 'ALL', label: t('allCategories') },
                ...NotificationCategorySchema.options.map((cat) => ({
                  value: cat,
                  label: cat,
                })),
              ]}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={readFilter === 'ALL' ? 'default' : 'outline'}
              onClick={() => {
                setCursor(undefined);
                setReadFilter('ALL');
              }}
            >
              {t('filterAll')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={readFilter === 'UNREAD' ? 'default' : 'outline'}
              onClick={() => {
                setCursor(undefined);
                setReadFilter('UNREAD');
              }}
            >
              {t('filterUnread')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={listQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        isEmpty={!listQuery.isLoading && !parsedErr && items.length === 0}
        emptyTitle={t('allCaughtUp')}
        emptyDescription={t('noUnreadSubtitle')}
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t('feedTitle')}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border/50 text-xs">
              {items.map((item) => {
                const isUnread = item.readAt === null;
                const isSelected = selectedNotificationId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`flex flex-wrap items-start justify-between gap-3 py-3 ${
                      isSelected ? 'bg-primary/[0.04] px-2 rounded-lg' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
                        <Badge tone="neutral">{item.category}</Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {item.eventKey}
                        </span>
                        {isUnread ? <Badge tone="info">{t('unreadTag')}</Badge> : null}
                      </div>
                      <p className="text-sm font-medium text-foreground">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{item.body}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatDhakaDateTime(item.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelectedNotificationId((prev) => (prev === item.id ? null : item.id));
                          setDeliveriesPage(1);
                        }}
                      >
                        {t('telemetry')}
                      </Button>
                      {item.actionUrl ? (
                        <Button type="button" size="sm" variant="outline" asChild>
                          <Link href={item.actionUrl}>{t('openAction')}</Link>
                        </Button>
                      ) : null}
                      {isUnread ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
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
              })}

              {cursor || nextCursor ? (
                <div className="flex items-center justify-center gap-2 pt-3">
                  {cursor ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCursor(undefined)}
                    >
                      Latest
                    </Button>
                  ) : null}
                  {nextCursor ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCursor(nextCursor)}
                    >
                      {t('loadOlder')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">{t('deliveryTelemetryTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="text-[11px] text-muted-foreground">{t('deliveryTelemetrySubtitle')}</p>
              {(deliveriesQuery.data?.data ?? []).length === 0 ? (
                <p className="py-4 text-center text-muted-foreground">{t('noDeliveriesYet')}</p>
              ) : (
                <div className="divide-y divide-border/50">
                  {(deliveriesQuery.data?.data ?? []).map((d) => (
                    <div key={d.id} className="space-y-1 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {d.channel} · {d.provider}
                        </span>
                        <StatusBadge status={d.status} />
                      </div>
                      {d.errorMessage ? (
                        <p className="break-words text-[11px] text-rose-700">{d.errorMessage}</p>
                      ) : null}
                      <p className="text-[10px] text-muted-foreground">
                        {formatDhakaDateTime(d.sentAt ?? d.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              {deliveriesPagination && deliveriesPagination.type === 'offset' ? (
                <PaginationBar
                  standalone
                  page={deliveriesPagination.page}
                  totalPages={deliveriesPagination.totalPages}
                  total={deliveriesPagination.total}
                  onPageChange={setDeliveriesPage}
                />
              ) : null}
            </CardContent>
          </Card>
        </div>
      </StateBoundary>
    </div>
  );
}
