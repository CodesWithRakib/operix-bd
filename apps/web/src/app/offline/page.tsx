'use client';

import Link from 'next/link';
import { RefreshCw, WifiOff, ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@operix/ui';

export default function OfflinePage() {
  const t = useTranslations('pwa');
  const tCommon = useTranslations('common');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="mb-6">
        <img
          src="/brand/operix-logo-full.svg"
          alt={tCommon('brandName')}
          width={180}
          height={50}
          className="h-10 w-auto"
        />
      </div>

      <Card className="w-full max-w-md border-border/70">
        <CardHeader className="grid-cols-1 gap-2 pb-3">
          <div className="col-span-full inline-flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
            <WifiOff className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="col-span-full text-base font-semibold">{t('offlineTitle')}</CardTitle>
          <p className="col-span-full text-xs leading-relaxed text-muted-foreground">{t('offlineSubtitle')}</p>
        </CardHeader>

        <CardContent className="space-y-3 pt-1">
          <div className="rounded-lg border border-border/60 bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            {t('offlineHint')}
          </div>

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

            <Button variant="outline" asChild className="flex-1">
              <Link href="/login">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tCommon('backToLogin')}</span>
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
