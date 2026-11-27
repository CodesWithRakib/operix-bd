'use client';

import { NotificationBellPopover } from '../../notifications/components/NotificationBellPopover';

import { useEffect, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Download, Globe, LogOut, ShieldAlert } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  Button,
  Separator,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  Skeleton,
  StatusBadge,
} from '@operix/ui';
import { apiSlice, useGetMeQuery, useLogoutMutation } from '../../../store/api-slice';
import { markSessionCleared } from '../../../store/auth-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { AppSidebar } from './AppSidebar';
import { TenantSwitcher } from './TenantSwitcher';
import { usePwaInstall } from '../../../components/pwa-provider';

export function WorkspaceSidebarShell({ children }: { children: ReactNode }) {
  const locale = useLocale() as SupportedLocale;
  const tCommon = useTranslations('common');
  const tPwa = useTranslations('pwa');
  const tWs = useTranslations('workspace');
  const pathname = usePathname();
  const router = useRouter();
  const dispatch = useAppDispatch();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const [isPending, startTransition] = useTransition();
  const { canInstall, promptInstall } = usePwaInstall();

  const meQuery = useGetMeQuery();
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();
  const me = meQuery.data?.data;

  useEffect(() => {
    if (meQuery.isError && 'status' in (meQuery.error as object)) {
      const errStatus = (meQuery.error as { status?: number }).status;
      if (errStatus === 401) {
        router.replace(`/login?redirect=${encodeURIComponent(pathname || '/app/dashboard')}`);
      }
    }
  }, [meQuery.isError, meQuery.error, pathname, router]);

  useEffect(() => {
    if (!me || activeTenantId || me.tenants.length === 0) {
      return;
    }
    const isGlobalPlatformAdmin = me.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
    );
    if (!isGlobalPlatformAdmin || me.tenants.length === 1) {
      dispatch(setActiveTenantId(me.tenants[0]?.id ?? null));
    }
  }, [me, activeTenantId, dispatch]);

  const handleToggleLocale = () => {
    const nextLocale: SupportedLocale = locale === 'bn' ? 'en' : 'bn';
    document.cookie = `operix_locale=${nextLocale}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => {
      router.refresh();
    });
  };

  const handleLogout = async () => {
    try {
      await logout().unwrap();
    } finally {
      router.replace('/login');
      dispatch(markSessionCleared());
      dispatch(apiSlice.util.resetApiState());
    }
  };

  if (meQuery.isLoading || (!me && !meQuery.isError)) {
    return (
      <div className="min-h-screen bg-background p-6">
        <div className="w-full space-y-4">
          <Skeleton className="h-12 w-full" />
          <div className="grid gap-4 md:grid-cols-[220px_1fr]">
            <Skeleton className="h-64 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        Redirecting to sign in...
      </div>
    );
  }

  return (
    <SidebarProvider defaultOpen>
      <AppSidebar me={me} onLogout={() => void handleLogout()} isLoggingOut={isLoggingOut} />

      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-card px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <SidebarTrigger />
            <Separator orientation="vertical" className="h-4" />
            <TenantSwitcher tenants={me.tenants} isPlatformStaff={me.user.isPlatformStaff} />
          </div>

          <div className="flex items-center gap-2">
            <NotificationBellPopover isPortal={pathname.startsWith('/portal')} />
            <div className="hidden text-right md:block">
              <p className="text-xs font-medium leading-none text-foreground">{me.user.fullName}</p>
              <p className="mt-0.5 text-[10px] leading-none text-muted-foreground">
                {me.roles.map((r) => r.roleCode).join(', ')}
              </p>
            </div>
            <StatusBadge
              status={me.user.mfaVerified ? 'ACTIVE' : 'PENDING'}
              label={me.user.mfaEnabled ? 'MFA On' : 'MFA Off'}
            />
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
                <span className="hidden lg:inline">{tPwa('installApp')}</span>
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleLogout()}
              disabled={isLoggingOut}
              className="hidden sm:inline-flex"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('signOut')}</span>
            </Button>
          </div>
        </header>

        <div className="w-full flex-1 space-y-4 p-4 sm:p-5">
          {me.mfaEnrollmentRequired ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300/80 bg-amber-50/70 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-amber-900">{tWs('mfaBannerTitle')}</p>
                  <p className="text-xs text-amber-800">{tWs('mfaBannerDesc')}</p>
                </div>
              </div>
              <Link
                href="/app/settings/security?enrollMfa=1"
                className="inline-flex h-8 items-center rounded-md bg-amber-700 px-3 text-xs font-medium text-white hover:bg-amber-800"
              >
                {tWs('mfaBannerAction')}
              </Link>
            </div>
          ) : null}

          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
