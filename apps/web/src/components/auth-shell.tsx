'use client';

import { useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { CheckCircle2, Download, Globe, KeyRound, LockKeyhole, ShieldCheck, UserPlus } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@operix/ui';
import { AuthIllustration, type AuthIllustrationVariant } from './auth-illustration';
import { BrandIcon, BrandLogo } from './brand-logo';
import { usePwaInstall } from './pwa-provider';

interface AuthShellProps {
  title: string;
  subtitle: string;
  variant?: AuthIllustrationVariant;
  badgeLabel?: string;
  children: ReactNode;
}

export function AuthShell({
  title,
  subtitle,
  variant = 'login',
  badgeLabel,
  children,
}: AuthShellProps) {
  const locale = useLocale() as SupportedLocale;
  const tCommon = useTranslations('common');
  const tAuth = useTranslations('auth');
  const tPwa = useTranslations('pwa');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const { canInstall, promptInstall } = usePwaInstall();

  const handleToggleLocale = () => {
    const nextLocale: SupportedLocale = locale === 'bn' ? 'en' : 'bn';
    document.cookie = `operix_locale=${nextLocale}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => {
      router.refresh();
    });
  };

  const showcase = (() => {
    switch (variant) {
      case 'recovery':
        return {
          icon: LockKeyhole,
          badge: tAuth('showcaseRecoveryBadge'),
          heading: tAuth('showcaseRecoveryHeading'),
          description: tAuth('showcaseRecoveryDesc'),
          features: [tAuth('showcaseRecoveryF1'), tAuth('showcaseRecoveryF2')],
        };
      case 'mfa':
        return {
          icon: KeyRound,
          badge: tAuth('showcaseMfaBadge'),
          heading: tAuth('showcaseMfaHeading'),
          description: tAuth('showcaseMfaDesc'),
          features: [tAuth('showcaseMfaF1'), tAuth('showcaseMfaF2')],
        };
      case 'invite':
        return {
          icon: UserPlus,
          badge: tAuth('showcaseInviteBadge'),
          heading: tAuth('showcaseInviteHeading'),
          description: tAuth('showcaseInviteDesc'),
          features: [tAuth('showcaseInviteF1'), tAuth('showcaseInviteF2')],
        };
      case 'login':
      default:
        return {
          icon: ShieldCheck,
          badge: tAuth('showcaseLoginBadge'),
          heading: tAuth('showcaseLoginHeading'),
          description: tAuth('showcaseLoginDesc'),
          features: [
            tAuth('showcaseFeatureInbox'),
            tAuth('showcaseFeatureCod'),
            tAuth('showcaseFeatureBilling'),
          ],
        };
    }
  })();

  const ShowcaseIcon = showcase.icon;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border/60 bg-card/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            aria-label={tCommon('brandName')}
          >
            <BrandLogo alt={tCommon('brandName')} className="h-7 sm:h-8" />
          </Link>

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

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 py-6 sm:px-6">
        <div className="grid w-full items-stretch gap-6 lg:grid-cols-12">
          <section
            aria-label={showcase.badge}
            className="hidden flex-col justify-between rounded-2xl border border-border/60 bg-gradient-to-br from-teal-50/75 via-card to-slate-50/90 p-6 lg:col-span-7 lg:flex"
          >
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-teal-200/80 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-primary">
                <ShowcaseIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showcase.badge}</span>
              </div>
              <h2 className="max-w-lg text-xl font-semibold leading-snug tracking-tight text-foreground">
                {showcase.heading}
              </h2>
              <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">
                {showcase.description}
              </p>
            </div>

            <div className="my-4 flex items-center justify-center">
              <AuthIllustration variant={variant} className="h-auto w-full max-w-[440px]" />
            </div>

            <ul className="grid gap-2 sm:grid-cols-1">
              {showcase.features.map((feat) => (
                <li
                  key={feat}
                  className="flex items-center gap-2 rounded-lg border border-border/50 bg-card/85 px-3 py-2 text-xs font-medium text-foreground"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col justify-center lg:col-span-5">
            <Card className="mx-auto w-full max-w-md rounded-2xl border-border/70 bg-card shadow-none">
              <CardHeader className="grid-cols-1 gap-2.5 px-6 pt-6 pb-3">
                <div className="col-span-full flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-primary">
                    <BrandIcon size={22} decorative className="rounded-md" />
                    <span className="text-xs font-semibold tracking-tight text-foreground">
                      {badgeLabel ?? tCommon('brandName')}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    <ShieldCheck className="h-3 w-3 text-primary" aria-hidden="true" />
                    <span>TLS • RBAC</span>
                  </span>
                </div>

                <div className="col-span-full space-y-1">
                  <CardTitle className="text-lg font-semibold tracking-tight text-foreground">
                    {title}
                  </CardTitle>
                  <p className="text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
                </div>
              </CardHeader>

              <CardContent className="px-6 pb-6 pt-2">{children}</CardContent>
            </Card>
          </section>
        </div>
      </main>

      <footer className="border-t border-border/50 bg-card/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-muted-foreground sm:px-6">
          <span>
            {tCommon('brandName')} — {tAuth('loginWorkspacesHint')}
          </span>
          <div className="flex items-center gap-3">
            <span>Asia/Dhaka (BST)</span>
            <Link href="/" className="font-medium text-foreground hover:text-primary hover:underline">
              {tAuth('systemStatusLink')}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
