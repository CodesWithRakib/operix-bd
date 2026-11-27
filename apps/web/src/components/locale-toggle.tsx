'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Globe } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import { Button, cn, type ButtonVariant } from '@operix/ui';

interface LocaleToggleProps {
  variant?: ButtonVariant;
  className?: string;
}

export function LocaleToggle({ variant = 'ghost', className }: LocaleToggleProps) {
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
    <Button
      variant={variant}
      size="sm"
      onClick={handleToggleLocale}
      disabled={isPending}
      title={tCommon('localeLabel')}
      className={cn(className)}
    >
      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{tCommon('switchLocale')}</span>
      <span className="sr-only"> ({tCommon('localeLabel')})</span>
    </Button>
  );
}
