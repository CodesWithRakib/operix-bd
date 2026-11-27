'use client';

import { useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Globe } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import { Button, cn } from '@operix/ui';
import { BrandLogo } from './brand-logo';

interface AuthHeaderProps {
  className?: string;
}

export function AuthTopBar({ className }: AuthHeaderProps) {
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
    <header className={cn('w-full', className)}>
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link
          href="/"
          className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          aria-label={tCommon('brandName')}
        >
          <BrandLogo alt={tCommon('brandName')} className="h-8" />
        </Link>

        <Button
          variant="ghost"
          size="sm"
          onClick={handleToggleLocale}
          disabled={isPending}
          title={tCommon('localeLabel')}
          className="bg-card/80 hover:bg-card"
        >
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{tCommon('switchLocale')}</span>
          <span className="sr-only"> ({tCommon('localeLabel')})</span>
        </Button>
      </div>
    </header>
  );
}

interface AuthShellProps {
  title: string;
  subtitle: string;
  illustration?: ReactNode;
  children: ReactNode;
  maxWidthClass?: string;
}

export function AuthShell({
  title,
  subtitle,
  illustration,
  children,
  maxWidthClass = 'max-w-md',
}: AuthShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AuthTopBar />

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 pb-10 pt-2 sm:px-6">
        {illustration ? (
          <div className="grid w-full items-center gap-8 lg:grid-cols-12">
            <div className="hidden lg:col-span-6 lg:flex lg:flex-col lg:items-center lg:justify-center">
              {illustration}
            </div>
            <div className="lg:col-span-6">
              <div className="mx-auto w-full max-w-[490px] rounded-2xl bg-card p-6 sm:p-7">
                <div className="mb-4 space-y-1">
                  <h3 className="text-xl font-semibold tracking-tight text-foreground">{title}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
                </div>
                {children}
              </div>
            </div>
          </div>
        ) : (
          <div className={cn('mx-auto w-full rounded-2xl bg-card p-6 sm:p-8', maxWidthClass)}>
            <div className="mb-5 space-y-1">
              <h3 className="text-xl font-semibold tracking-tight text-foreground">{title}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
            </div>
            {children}
          </div>
        )}
      </main>
    </div>
  );
}
