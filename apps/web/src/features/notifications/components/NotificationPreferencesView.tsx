'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BellRing, Clock, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  NotificationCategorySchema,
  type NotificationCategory,
  type NotificationPrefItemDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  PageHeader,
  StateBoundary,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetNotificationPreferencesQuery,
  useUpdateNotificationPreferencesMutation,
} from '../api/notifications.api';

const MANAGED_CATEGORIES: readonly NotificationCategory[] = [
  'GENERAL',
  'INBOX',
  'ORDERS',
  'COD',
  'COURIER',
  'RETURNS',
  'SLA',
  'BILLING',
  'SUPPORT',
  'SECURITY',
  'TASKS',
];

function buildDefaultPrefs(): Record<string, NotificationPrefItemDto> {
  const out: Record<string, NotificationPrefItemDto> = {};
  for (const cat of MANAGED_CATEGORIES) {
    out[cat] = {
      category: cat,
      inAppEnabled: true,
      emailEnabled: cat === 'SECURITY' || cat === 'BILLING' || cat === 'SUPPORT' || cat === 'GENERAL',
      pushEnabled: cat === 'INBOX' || cat === 'SLA' || cat === 'SECURITY',
      quietHoursStart: '23:00',
      quietHoursEnd: '08:00',
    };
  }
  return out;
}

export function NotificationPreferencesView({ isPortal = false }: { isPortal?: boolean }) {
  const t = useTranslations('notifications');
  const { data: meRes } = useGetMeQuery();
  const me = meRes?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? undefined;
  const canRead = Boolean(me?.permissions.some((p) => p.key === 'notifications.read'));

  const prefsQuery = useGetNotificationPreferencesQuery(
    resolvedTenantId ? { tenantId: resolvedTenantId } : undefined,
    { skip: !me || !canRead },
  );
  const [updatePrefs, updateState] = useUpdateNotificationPreferencesMutation();

  const [rows, setRows] = useState<Record<string, NotificationPrefItemDto>>(buildDefaultPrefs);
  const [quietEnabled, setQuietEnabled] = useState(true);
  const [quietStart, setQuietStart] = useState('23:00');
  const [quietEnd, setQuietEnd] = useState('08:00');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const serverRows = prefsQuery.data?.data;
    if (!serverRows || serverRows.length === 0) return;

    const merged = buildDefaultPrefs();
    let foundStart: string | null = null;
    let foundEnd: string | null = null;
    let hasQuietRow = false;

    for (const row of serverRows) {
      const parsedCat = NotificationCategorySchema.safeParse(row.category);
      if (!parsedCat.success) continue;
      merged[parsedCat.data] = {
        category: parsedCat.data,
        inAppEnabled: row.inAppEnabled,
        emailEnabled: row.emailEnabled,
        pushEnabled: row.pushEnabled,
        quietHoursStart: row.quietHoursStart ? row.quietHoursStart.slice(0, 5) : null,
        quietHoursEnd: row.quietHoursEnd ? row.quietHoursEnd.slice(0, 5) : null,
      };
      if (row.quietHoursStart && row.quietHoursEnd) {
        hasQuietRow = true;
        foundStart = row.quietHoursStart.slice(0, 5);
        foundEnd = row.quietHoursEnd.slice(0, 5);
      }
    }

    setRows(merged);
    if (hasQuietRow && foundStart && foundEnd) {
      setQuietEnabled(true);
      setQuietStart(foundStart);
      setQuietEnd(foundEnd);
    } else if (serverRows.length > 0) {
      setQuietEnabled(false);
    }
  }, [prefsQuery.data]);

  const parsedErr = parseRtkError(prefsQuery.error);

  const handleToggle = (
    category: NotificationCategory,
    field: 'inAppEnabled' | 'emailEnabled' | 'pushEnabled',
    next: boolean,
  ) => {
    setRows((prev) => {
      const current = prev[category] ?? {
        category,
        inAppEnabled: true,
        emailEnabled: true,
        pushEnabled: false,
        quietHoursStart: quietEnabled ? quietStart : null,
        quietHoursEnd: quietEnabled ? quietEnd : null,
      };
      return {
        ...prev,
        [category]: {
          ...current,
          [field]: next,
        },
      };
    });
  };

  const handleSave = async () => {
    setStatusMsg(null);
    setErrorMsg(null);

    const preferences: NotificationPrefItemDto[] = MANAGED_CATEGORIES.map((cat) => ({
      ...(rows[cat] ?? {
        category: cat,
        inAppEnabled: true,
        emailEnabled: true,
        pushEnabled: false,
      }),
      quietHoursStart: quietEnabled ? quietStart : null,
      quietHoursEnd: quietEnabled ? quietEnd : null,
    }));

    try {
      await updatePrefs({
        tenantId: resolvedTenantId,
        preferences,
      }).unwrap();
      setStatusMsg(t('prefsSaved'));
    } catch (err) {
      const parsed = parseRtkError(err);
      setErrorMsg(parsed?.message ?? 'Failed to save notification preferences.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('prefsTitle')}
        description={t('prefsSubtitle')}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href={isPortal ? '/portal/notifications' : '/app/notifications'}>
                {t('viewAllLink')}
              </Link>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={updateState.isLoading}
              onClick={() => {
                void handleSave();
              }}
              data-testid="save-notification-prefs"
            >
              <Save className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {updateState.isLoading ? t('saving') : t('savePreferences')}
            </Button>
          </>
        }
      />

      {statusMsg ? (
        <div className="rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800">
          {statusMsg}
        </div>
      ) : null}
      {errorMsg ? (
        <div className="rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      ) : null}

      <StateBoundary
        isLoading={prefsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      >
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t('quietHoursTitle')}</span>
              </span>
              <Badge tone={quietEnabled ? 'info' : 'neutral'}>Asia/Dhaka (BST)</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">{t('quietHoursToggleLabel')}</p>
                <p className="text-muted-foreground">{t('quietHoursHint')}</p>
              </div>
              <Switch
                checked={quietEnabled}
                onCheckedChange={setQuietEnabled}
                data-testid="quiet-hours-switch"
              />
            </div>

            {quietEnabled ? (
              <div className="grid max-w-md gap-3 sm:grid-cols-2">
                <FormField label={t('quietStartLabel')} htmlFor="quiet-hours-start">
                  <Input
                    id="quiet-hours-start"
                    type="time"
                    value={quietStart}
                    onChange={(e) => setQuietStart(e.target.value)}
                  />
                </FormField>
                <FormField label={t('quietEndLabel')} htmlFor="quiet-hours-end">
                  <Input
                    id="quiet-hours-end"
                    type="time"
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(e.target.value)}
                  />
                </FormField>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <BellRing className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{t('channelsMatrixTitle')}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('colCategory')}</TableHead>
                  <TableHead>{t('colInApp')}</TableHead>
                  <TableHead>{t('colEmail')}</TableHead>
                  <TableHead>{t('colWebPush')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {MANAGED_CATEGORIES.map((cat) => {
                  const row = rows[cat] ?? {
                    category: cat,
                    inAppEnabled: true,
                    emailEnabled: true,
                    pushEnabled: false,
                  };
                  return (
                    <TableRow key={cat}>
                      <TableCell className="font-medium text-foreground">{cat}</TableCell>
                      <TableCell>
                        <Switch
                          aria-label={`${cat} ${t('colInApp')}`}
                          checked={row.inAppEnabled}
                          onCheckedChange={(v) => handleToggle(cat, 'inAppEnabled', v)}
                        />
                      </TableCell>
                      <TableCell>
                        <Switch
                          aria-label={`${cat} ${t('colEmail')}`}
                          checked={row.emailEnabled}
                          onCheckedChange={(v) => handleToggle(cat, 'emailEnabled', v)}
                        />
                      </TableCell>
                      <TableCell>
                        <Switch
                          aria-label={`${cat} ${t('colWebPush')}`}
                          checked={row.pushEnabled}
                          onCheckedChange={(v) => handleToggle(cat, 'pushEnabled', v)}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </StateBoundary>
    </div>
  );
}
