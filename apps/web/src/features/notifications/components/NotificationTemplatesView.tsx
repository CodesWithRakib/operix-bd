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
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StateBoundary,
  Switch,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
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

  const templatesQuery = useGetNotificationTemplatesQuery(
    resolvedTenantId ? { tenantId: resolvedTenantId } : undefined,
    { skip: !me || !canManage },
  );
  const [upsertTemplate, upsertState] = useUpsertNotificationTemplateMutation();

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

  const parsedErr = parseRtkError(templatesQuery.error);
  const allTemplates = templatesQuery.data?.data ?? [];
  const filteredTemplates =
    channelFilter === 'ALL'
      ? allTemplates
      : allTemplates.filter((item) => item.channel === channelFilter);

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

      <div className="rounded-lg border border-amber-500/40 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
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
                  <FormField label={t('channelLabel')}>
                    <Select
                      value={channel}
                      onValueChange={(v) => setChannel(v as NotificationChannel)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {NotificationChannelSchema.options.map((ch) => (
                          <SelectItem key={ch} value={ch}>
                            {ch}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>

                  <FormField label={t('localeLabel')}>
                    <Select value={locale} onValueChange={(v) => setLocale(v as 'en' | 'bn')}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="en">English (en)</SelectItem>
                        <SelectItem value="bn">বাংলা (bn)</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>

                  <FormField label={t('scopeLabel')}>
                    <Select value={scope} onValueChange={(v) => setScope(v as 'TENANT' | 'GLOBAL')}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="TENANT">Tenant</SelectItem>
                        <SelectItem value="GLOBAL">Global</SelectItem>
                      </SelectContent>
                    </Select>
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
                  <span className="font-medium text-foreground">{t('activeLabel')}</span>
                  <Switch checked={isActive} onCheckedChange={setIsActive} />
                </div>

                {feedback ? (
                  <p className="rounded-md border border-emerald-500/40 bg-emerald-50/70 px-2.5 py-1.5 text-emerald-800">
                    {feedback}
                  </p>
                ) : null}
                {errMsg ? (
                  <p className="rounded-md border border-rose-500/40 bg-rose-50/70 px-2.5 py-1.5 text-rose-800">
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
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t('templatesCatalogTitle')} ({filteredTemplates.length})</span>
              </CardTitle>
              <div className="w-40">
                <Select value={channelFilter} onValueChange={setChannelFilter}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">{t('allChannels')}</SelectItem>
                    {NotificationChannelSchema.options.map((ch) => (
                      <SelectItem key={ch} value={ch}>
                        {ch}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent className="divide-y divide-border/50 text-xs">
              {filteredTemplates.map((tpl) => (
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
            </CardContent>
          </Card>
        </div>
      </StateBoundary>
    </div>
  );
}
