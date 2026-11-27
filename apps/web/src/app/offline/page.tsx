'use client';

import Link from 'next/link';
import { ArrowLeft, RefreshCw, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@operix/ui';
import { BrandLogo } from '../../components/brand-logo';

export default function OfflinePage() {
  const t = useTranslations('pwa');
  const tCommon = useTranslations('common');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="mb-6">
        <BrandLogo alt={tCommon('brandName')} className="h-9" />
      </div>

      <div className="w-full max-w-md space-y-4 rounded-2xl bg-card p-6 sm:p-8">
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
          <WifiOff className="h-5 w-5" aria-hidden="true" />
        </div>

        <div className="space-y-1">
          <h3 className="text-lg font-semibold tracking-tight">{t('offlineTitle')}</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('offlineSubtitle')}</p>
        </div>

        <p className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground">
          {t('offlineHint')}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="flex-1"
            onClick={() => {
              if (typeof window !== 'undefined') {
                window.location.reload();
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('retryConnection')}</span>
          </Button>

          <Button variant="secondary" asChild className="flex-1">
            <Link href="/login">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('backToLogin')}</span>
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
