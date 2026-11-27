'use client';

import { useState, type FormEvent } from 'react';
import { FileText, Plus, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  assertPiiSafePreview,
  NotificationChannelSchema,
  type NotificationChannel,
  type NotificationTemplateDto,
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
  Label,
  PageHeader,
  PaginationBar,
  SelectField,
  StateBoundary,
  Switch,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetNotificationTemplatesQuery,
  useUpsertNotificationTemplateMutation,
} from '../api/notifications.api';

export function NotificationTemplatesView() {
  const t = useTranslations('notifications');
  const { data: meRes } = useGetMeQuery();
  const me = meRes?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? undefined;
  const canManage = Boolean(
    me?.permissions.some((p) => p.key === 'notifications.templates.manage'),
  );

  const [eventKey, setEventKey] = useState('order_created');
  const [channel, setChannel] = useState<NotificationChannel>('EMAIL');
  const [locale, setLocale] = useState<'en' | 'bn'>('en');
  const [scope, setScope] = useState<'TENANT' | 'GLOBAL'>('TENANT');
  const [subject, setSubject] = useState('Order #{{orderNumber}} update');
  const [bodyTemplate, setBodyTemplate] = useState(
    '<p>Order <strong>#{{orderNumber}}</strong> requires team follow-up.</p>',
  );
  const [isActive, setIsActive] = useState(true);
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const { page, setPage, search, debouncedSearch, setSearch } = useTableQueryState({
    initialSortBy: 'eventKey',
    initialSortOrder: 'asc',
  });

  const templatesQuery = useGetNotificationTemplatesQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 25,
      channel: channelFilter === 'ALL' ? undefined : (channelFilter as NotificationChannel),
      search: debouncedSearch.trim() || undefined,
      sortBy: 'eventKey',
      sortOrder: 'asc',
    },
    { skip: !me || !canManage },
  );
  const [upsertTemplate, upsertState] = useUpsertNotificationTemplateMutation();

  const parsedErr = parseRtkError(templatesQuery.error);
  const templates = templatesQuery.data?.data ?? [];
  const pagination = templatesQuery.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : templates.length;

  const loadTemplateIntoEditor = (tpl: NotificationTemplateDto) => {
    setEventKey(tpl.eventKey);
    setChannel(tpl.channel);
    setLocale(tpl.locale === 'bn' ? 'bn' : 'en');
    setScope(tpl.tenantId ? 'TENANT' : 'GLOBAL');
    setSubject(tpl.subject ?? '');
    setBodyTemplate(tpl.bodyTemplate);
    setIsActive(tpl.isActive);
    setFeedback(null);
    setErrMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setErrMsg(null);

    try {
      assertPiiSafePreview({
        channel,
        subject: subject.trim() || null,
        bodyTemplate,
      });

      await upsertTemplate({
        tenantId: resolvedTenantId,
        body: {
          tenantId: scope === 'TENANT' ? (resolvedTenantId ?? null) : null,
          eventKey: eventKey.trim(),
          channel,
          locale,
          subject: subject.trim() || null,
          bodyTemplate: bodyTemplate.trim(),
          isActive,
        },
      }).unwrap();
      setFeedback(t('templateSaved'));
    } catch (err) {
      if (err instanceof Error) {
        setErrMsg(err.message);
      } else {
        const parsed = parseRtkError(err);
        setErrMsg(parsed?.message ?? 'Save failed');
      }
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('templatesTitle')} description={t('templatesSubtitle')} />

      <div className="flex items-center gap-2 rounded-xl bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>{t('templatePiiGuardHint')}</span>
      </div>

      <StateBoundary
        isLoading={templatesQuery.isLoading}
        isForbidden={!canManage || parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Plus className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t('templateEditorTitle')}</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                <FormField label={t('eventKeyLabel')} htmlFor="tpl-event-key">
                  <Input
                    id="tpl-event-key"
                    value={eventKey}
                    onChange={(e) => setEventKey(e.target.value)}
                    placeholder="order_created"
                    required
                  />
                </FormField>

                <div className="grid gap-2 sm:grid-cols-3">
                  <FormField label={t('channelLabel')} htmlFor="tpl-channel">
                    <SelectField
                      id="tpl-channel"
                      value={channel}
                      onValueChange={(v) => setChannel(v as NotificationChannel)}
                      options={NotificationChannelSchema.options.map((ch) => ({
                        value: ch,
                        label: ch,
                      }))}
                    />
                  </FormField>

                  <FormField label={t('localeLabel')} htmlFor="tpl-locale">
                    <SelectField
                      id="tpl-locale"
                      value={locale}
                      onValueChange={(v) => setLocale(v as 'en' | 'bn')}
                      options={[
                        { value: 'en', label: 'English (en)' },
                        { value: 'bn', label: 'বাংলা (bn)' },
                      ]}
                    />
                  </FormField>

                  <FormField label={t('scopeLabel')} htmlFor="tpl-scope">
                    <SelectField
                      id="tpl-scope"
                      value={scope}
                      onValueChange={(v) => setScope(v as 'TENANT' | 'GLOBAL')}
                      options={[
                        { value: 'TENANT', label: 'Tenant' },
                        { value: 'GLOBAL', label: 'Global' },
                      ]}
                    />
                  </FormField>
                </div>

                <FormField label={t('subjectLabel')} htmlFor="tpl-subject">
                  <Input
                    id="tpl-subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Order #{{orderNumber}}"
                  />
                </FormField>

                <FormField label={t('bodyTemplateLabel')} htmlFor="tpl-body">
                  <Textarea
                    id="tpl-body"
                    rows={5}
                    value={bodyTemplate}
                    onChange={(e) => setBodyTemplate(e.target.value)}
                    required
                  />
                </FormField>

                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="tpl-active" className="cursor-pointer font-medium text-foreground">
                    {t('activeLabel')}
                  </Label>
                  <Switch id="tpl-active" checked={isActive} onCheckedChange={setIsActive} />
                </div>

                {feedback ? (
                  <p className="rounded-xl bg-emerald-50/80 px-3 py-2 text-emerald-800">
                    {feedback}
                  </p>
                ) : null}
                {errMsg ? (
                  <p className="rounded-xl bg-rose-50/80 px-3 py-2 text-rose-800">
                    {errMsg}
                  </p>
                ) : null}

                <Button type="submit" size="sm" className="w-full" disabled={upsertState.isLoading}>
                  {upsertState.isLoading ? t('saving') : t('saveTemplate')}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t('templatesCatalogTitle')} ({totalCount})</span>
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Search templates"
                  className="h-8 w-48 text-xs"
                  placeholder="Search event key or text..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="w-40">
                  <SelectField
                    size="sm"
                    aria-label={t('channelLabel')}
                    value={channelFilter}
                    onValueChange={(v) => {
                      setChannelFilter(v);
                      setPage(1);
                    }}
                    options={[
                      { value: 'ALL', label: t('allChannels') },
                      ...NotificationChannelSchema.options.map((ch) => ({
                        value: ch,
                        label: ch,
                      })),
                    ]}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-border/50 px-6 text-xs">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-medium text-foreground">{tpl.eventKey}</span>
                        <Badge tone="info">{tpl.channel}</Badge>
                        <Badge tone="neutral">{tpl.locale.toUpperCase()}</Badge>
                        <Badge tone={tpl.tenantId ? 'warning' : 'success'}>
                          {tpl.tenantId ? 'Tenant Override' : 'Global Default'}
                        </Badge>
                      </div>
                      {tpl.subject ? (
                        <p className="font-medium text-foreground">{tpl.subject}</p>
                      ) : null}
                      <p className="line-clamp-2 text-[11px] text-muted-foreground">
                        {tpl.bodyTemplate}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {formatDhakaDateTime(tpl.updatedAt)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => loadTemplateIntoEditor(tpl)}
                    >
                      {t('edit')}
                    </Button>
                  </div>
                ))}
              </div>
              {pagination && pagination.type === 'offset' ? (
                <PaginationBar
                  page={pagination.page}
                  totalPages={pagination.totalPages}
                  total={pagination.total}
                  onPageChange={setPage}
                />
              ) : null}
            </CardContent>
          </Card>
        </div>
      </StateBoundary>
    </div>
  );
}
