'use client';

import { useEffect, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  Activity,
  Building2,
  FileSearch,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Shield,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import type { PermissionKey } from '@operix/contracts';
import { Button, Skeleton, StatusBadge } from '@operix/ui';
import { apiSlice, useGetMeQuery, useLogoutMutation } from '../store/api-slice';
import { markSessionCleared } from '../store/auth-slice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setActiveTenantId } from '../store/ui-slice';

interface NavEntry {
  href: string;
  labelKey:
    | 'navDashboard'
    | 'navPortal'
    | 'navProfile'
    | 'navSecurity'
    | 'navRoles'
    | 'navPermissions'
    | 'navAuditLogs'
    | 'navPlatformUsers';
  icon: typeof LayoutDashboard;
  requiredPerm?: PermissionKey;
  staffOnly?: boolean;
  clientOrPlatform?: boolean;
}

const NAV_ENTRIES: readonly NavEntry[] = [
  { href: '/app/dashboard', labelKey: 'navDashboard', icon: LayoutDashboard, staffOnly: true },
  { href: '/portal/dashboard', labelKey: 'navPortal', icon: Building2, clientOrPlatform: true },
  { href: '/app/settings/profile', labelKey: 'navProfile', icon: UserCheck },
  { href: '/app/settings/security', labelKey: 'navSecurity', icon: Shield },
  {
    href: '/app/settings/roles',
    labelKey: 'navRoles',
    icon: KeyRound,
    requiredPerm: 'security.audit.read',
  },
  {
    href: '/app/settings/permissions',
    labelKey: 'navPermissions',
    icon: Activity,
    requiredPerm: 'security.audit.read',
  },
  {
    href: '/app/settings/audit-logs',
    labelKey: 'navAuditLogs',
    icon: FileSearch,
    requiredPerm: 'security.audit.read',
  },
  {
    href: '/platform/users',
    labelKey: 'navPlatformUsers',
    icon: Users,
    requiredPerm: 'platform.users.read',
    staffOnly: true,
  },
];

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const locale = useLocale() as SupportedLocale;
  const tCommon = useTranslations('common');
  const tWs = useTranslations('workspace');
  const pathname = usePathname();
  const router = useRouter();
  const dispatch = useAppDispatch();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const [isPending, startTransition] = useTransition();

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
    if (me && me.tenants.length === 1 && !activeTenantId && !me.user.isPlatformStaff) {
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
        <div className="mx-auto max-w-6xl space-y-4">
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

  const permSet = new Set(me.permissions.map((p) => p.key));
  const visibleNav = NAV_ENTRIES.filter((entry) => {
    if (entry.staffOnly && !me.user.isPlatformStaff) return false;
    if (entry.clientOrPlatform && me.user.isPlatformStaff && me.tenants.length === 0) return false;
    if (entry.requiredPerm && !permSet.has(entry.requiredPerm)) return false;
    return true;
  });

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/60 bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href={me.user.isPlatformStaff ? '/app/dashboard' : '/portal/dashboard'} className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                OX
              </span>
              <span className="text-sm font-semibold">{tCommon('brandName')}</span>
            </Link>

            {me.tenants.length > 0 ? (
              <select
                id="workspace-tenant-select"
                name="activeTenantId"
                aria-label="Active workspace tenant"
                value={activeTenantId ?? ''}
                onChange={(e) => dispatch(setActiveTenantId(e.target.value || null))}
                className="h-8 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/30"
              >
                {me.user.isPlatformStaff ? <option value="">Platform Scope (All)</option> : null}
                {me.tenants.map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium text-foreground">{me.user.fullName}</p>
              <p className="text-[11px] text-muted-foreground">{me.roles.map((r) => r.roleCode).join(', ')}</p>
            </div>
            <StatusBadge
              status={me.user.mfaVerified ? 'ACTIVE' : 'PENDING'}
              label={me.user.mfaEnabled ? 'MFA On' : 'MFA Off'}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleLocale}
              disabled={isPending}
              aria-label={tCommon('localeLabel')}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('switchLocale')}</span>
            </Button>
            <Button variant="outline" size="sm" onClick={handleLogout} disabled={isLoggingOut}>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tCommon('signOut')}</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[210px_1fr]">
        <aside aria-label="Workspace navigation" className="space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tWs(item.labelKey)}</span>
              </Link>
            );
          })}
        </aside>

        <main className="min-w-0 space-y-4">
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
        </main>
      </div>
    </div>
  );
}
