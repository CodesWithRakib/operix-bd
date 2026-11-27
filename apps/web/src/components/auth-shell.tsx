'use client';

import { useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Globe, ShieldCheck } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@operix/ui';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  const locale = useLocale() as SupportedLocale;
  const tCommon = useTranslations('common');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleToggleLocale = () => {
    const nextLocale: SupportedLocale = locale === 'bn' ? 'en' : 'bn';
    document.cookie = `operix_locale=${nextLocale}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => {
      router.refresh();
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border/60 bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
              OX
            </span>
            <span className="text-sm font-semibold">{tCommon('brandName')}</span>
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
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <Card className="w-full max-w-md border-border/70">
          <CardHeader className="space-y-1">
            <div className="flex items-center gap-2 text-primary">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span className="text-xs font-medium uppercase tracking-wide">{tCommon('brandName')}</span>
            </div>
            <CardTitle className="text-lg font-semibold tracking-tight">{title}</CardTitle>
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
      </main>
    </div>
  );
}
