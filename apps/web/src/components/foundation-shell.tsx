'use client';

import { useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Activity, Download, ExternalLink, Globe, LogIn } from 'lucide-react';
import { DEFAULT_TIMEZONE, type SupportedLocale } from '@operix/config';
import { formatBdtMinor, type HealthReadyResponse, type SuccessEnvelope } from '@operix/contracts';
import { Button, Card, CardContent, CardHeader, CardTitle, StateBoundary, StatusBadge } from '@operix/ui';
import { useGetApiLiveQuery, useGetApiReadyQuery } from '../store/api-slice';
import { formatDhakaDateTime } from '../lib/datetime';
import { BrandIcon } from './brand-logo';
import { usePwaInstall } from './pwa-provider';

interface FoundationShellProps {
  locale: SupportedLocale;
  renderedAtIso: string;
}

export function FoundationShell({ locale, renderedAtIso }: FoundationShellProps) {
  const tCommon = useTranslations('common');
  const tPwa = useTranslations('pwa');
  const t = useTranslations('foundation');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const { canInstall, promptInstall } = usePwaInstall();

  const liveQuery = useGetApiLiveQuery();
  const readyQuery = useGetApiReadyQuery();

  const handleToggleLocale = () => {
    const nextLocale: SupportedLocale = locale === 'bn' ? 'en' : 'bn';
    document.cookie = `operix_locale=${nextLocale}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => {
      router.refresh();
    });
  };

  const readyPayload =
    readyQuery.data?.data ??
    ((readyQuery.error &&
      'data' in readyQuery.error &&
      (readyQuery.error.data as SuccessEnvelope<HealthReadyResponse> | undefined)?.data) ||
      undefined);

  const apiDocsUrl = `${(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/api\/v1$/, '')}/api/docs`;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/60 bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <BrandIcon size={30} alt={tCommon('brandName')} className="rounded-md" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{tCommon('brandName')}</span>
                <StatusBadge status="ACTIVE" label={tCommon('phaseBadge')} />
              </div>
              <p className="text-xs text-muted-foreground">{tCommon('tagline')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canInstall ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void promptInstall()}
                aria-label={tPwa('installApp')}
                title={tPwa('installApp')}
                className="border-primary/30 text-primary hover:bg-primary/5"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{tPwa('installApp')}</span>
              </Button>
            ) : null}
            <Link
              href="/login"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('signIn')}</span>
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleLocale}
              disabled={isPending}
              title={tCommon('localeLabel')}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('switchLocale')}</span>
              <span className="sr-only"> ({tCommon('localeLabel')})</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
                  {t('apiCardTitle')}
                </span>
                <a
                  href={apiDocsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t('apiDocsLink')}
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <StateBoundary
                isLoading={liveQuery.isLoading}
                errorMessage={liveQuery.error ? 'API unreachable on port 4000' : null}
                onRetry={() => {
                  void liveQuery.refetch();
                  void readyQuery.refetch();
                }}
              >
                <div className="space-y-2 text-sm">
                  <div className="flex items-center justify-between rounded-md border border-border/60 bg-muted/40 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{t('apiLiveLabel')}</span>
                    <StatusBadge
                      status={liveQuery.data?.data.status === 'ok' ? 'ACTIVE' : 'FAILED'}
                      label={liveQuery.data?.data.status?.toUpperCase() ?? 'DOWN'}
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border/60 bg-muted/40 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{t('apiReadyLabel')}</span>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        status={readyPayload?.checks.database === 'UP' ? 'ACTIVE' : 'PENDING'}
                        label={`PG: ${readyPayload?.checks.database ?? 'CHECKING'}`}
                      />
                      <StatusBadge
                        status={readyPayload?.checks.redis === 'UP' ? 'ACTIVE' : 'WARNING'}
                        label={`Redis: ${readyPayload?.checks.redis ?? 'CHECKING'}`}
                      />
                    </div>
                  </div>
                  {liveQuery.data?.meta.requestId ? (
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Correlation ID: {liveQuery.data.meta.requestId}
                    </p>
                  ) : null}
                </div>
              </StateBoundary>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('statusPreviewTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2 rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{t('sampleMoneyLabel')}</span>
                  <span className="font-semibold tabular-nums">{formatBdtMinor(7000, locale)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{t('sampleTimeLabel')}</span>
                  <span className="font-medium tabular-nums" title={DEFAULT_TIMEZONE}>
                    {formatDhakaDateTime(renderedAtIso, locale)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <StatusBadge status="ACTIVE" />
                <StatusBadge status="PENDING_VERIFICATION" />
                <StatusBadge status="IN_TRANSIT" />
                <StatusBadge status="FAILED" />
                <StatusBadge status="UNKNOWN" />
              </div>

              <p className="text-xs text-muted-foreground">{t('nextPhaseNote')}</p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
