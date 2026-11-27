'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, LogOut, Shield, ShieldAlert, UserCheck } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  Skeleton,
  StatusBadge,
} from '@operix/ui';
import { LocaleToggle } from '../../../components/locale-toggle';
import { apiSlice, useGetMeQuery, useLogoutMutation } from '../../../store/api-slice';
import { markSessionCleared } from '../../../store/auth-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { NotificationBellPopover } from '../../notifications/components/NotificationBellPopover';
import { AppSidebar } from './AppSidebar';
import { TenantSwitcher } from './TenantSwitcher';

function getInitials(fullName: string): string {
  const clean = fullName.replace(/\([^)]*\)/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'OP';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function WorkspaceSidebarShell({ children }: { children: ReactNode }) {
  const tCommon = useTranslations('common');
  const tWs = useTranslations('workspace');
  const pathname = usePathname();
  const router = useRouter();
  const dispatch = useAppDispatch();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);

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

  const displayName = me.user.fullName.replace(/\s*\([^)]*\)\s*/g, '').trim() || me.user.fullName;
  const primaryRole = me.roles.map((r) => r.roleCode).join(', ');

  return (
    <SidebarProvider defaultOpen>
      <AppSidebar me={me} />

      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="h-8 w-8 rounded-lg bg-card hover:bg-card/80 text-foreground" />
            <TenantSwitcher tenants={me.tenants} isPlatformStaff={me.user.isPlatformStaff} />
          </div>

          <div className="flex items-center gap-2">
            <NotificationBellPopover isPortal={pathname.startsWith('/portal')} />

            <LocaleToggle className="h-8 rounded-lg bg-card px-2.5 hover:bg-card/80" />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-2 rounded-full bg-card pl-1.5 pr-2.5 text-xs hover:bg-card/80"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
                  >
                    {getInitials(me.user.fullName)}
                  </span>
                  <span className="hidden max-w-[140px] truncate font-medium text-foreground sm:inline">
                    {displayName}
                  </span>
                  <span className="sr-only sm:hidden">{displayName}</span>
                  <span className="sr-only"> account menu</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="end" className="w-64 p-1.5">
                <DropdownMenuLabel className="space-y-1.5 px-2.5 py-2 font-normal">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {displayName}
                    </span>
                    <StatusBadge
                      status={me.user.mfaVerified ? 'ACTIVE' : 'PENDING'}
                      label={me.user.mfaEnabled ? 'MFA On' : 'MFA Off'}
                      className="text-[10px]"
                    />
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">{me.user.email}</p>
                  {primaryRole ? (
                    <p className="truncate font-mono text-[10px] text-primary">{primaryRole}</p>
                  ) : null}
                </DropdownMenuLabel>

                <DropdownMenuSeparator />

                <DropdownMenuItem asChild>
                  <Link href="/app/settings/profile" className="cursor-pointer">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tWs('navProfile')}</span>
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuItem asChild>
                  <Link href="/app/settings/security" className="cursor-pointer">
                    <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tWs('navSecurity')}</span>
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem
                  disabled={isLoggingOut}
                  onSelect={() => void handleLogout()}
                  className="cursor-pointer text-rose-600 focus:bg-rose-50 focus:text-rose-700"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tCommon('signOut')}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div className="w-full flex-1 space-y-4 px-4 pb-6 pt-2 sm:px-6">
          {me.mfaEnrollmentRequired ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50/90 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-amber-900">{tWs('mfaBannerTitle')}</p>
                  <p className="text-xs text-amber-800">{tWs('mfaBannerDesc')}</p>
                </div>
              </div>
              <Button
                asChild
                size="sm"
                className="bg-amber-700 text-white hover:bg-amber-800"
              >
                <Link href="/app/settings/security?enrollMfa=1">
                  {tWs('mfaBannerAction')}
                </Link>
              </Button>
            </div>
          ) : null}

          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
