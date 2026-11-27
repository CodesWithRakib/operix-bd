"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ChevronDown,
  LogOut,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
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
} from "@operix/ui";
import { LocaleToggle } from "../../../components/locale-toggle";
import { resolvePostLoginRoute } from "../../../lib/auth-routing";
import {
  apiSlice,
  useGetMeQuery,
  useLogoutMutation,
} from "../../../store/api-slice";
import {
  clearMfaChallenge,
  markSessionCleared,
} from "../../../store/auth-slice";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { resetUiContext, setActiveTenantId } from "../../../store/ui-slice";
import { NotificationBellPopover } from "../../notifications/components/NotificationBellPopover";
import { checkRouteAccess } from "../config/rbac";
import { useWorkspaceRealtimeRbac } from "../hooks/use-workspace-realtime-rbac";
import { AppSidebar } from "./AppSidebar";
import { TenantSwitcher } from "./TenantSwitcher";

function getInitials(fullName: string): string {
  const clean = fullName.replace(/\([^)]*\)/g, "").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OP";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export function WorkspaceSidebarShell({ children }: { children: ReactNode }) {
  const tCommon = useTranslations("common");
  const tWs = useTranslations("workspace");
  const pathname = usePathname();
  const router = useRouter();
  const dispatch = useAppDispatch();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const [hasSignedOut, setHasSignedOut] = useState(false);
  const meQuery = useGetMeQuery(undefined, { skip: hasSignedOut });
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();
  const me = meQuery.data?.data;
  const [rbacSyncNotice, setRbacSyncNotice] = useState<string | null>(null);

  const lastTenantSyncRef = useRef<string | null>(activeTenantId);

  useWorkspaceRealtimeRbac({
    enabled: Boolean(me),
    userId: me?.user.id,
    mfaEnrollmentRequired: me?.mfaEnrollmentRequired,
    onRbacUpdated: (payload) => {
      const label =
        payload.reason === "ROLE_PERMISSIONS_UPDATED"
          ? `Role permissions updated${payload.roleCode ? ` (${payload.roleCode})` : ""} — access synced live.`
          : "Your workspace roles and permissions were updated in real time.";
      setRbacSyncNotice(label);
    },
  });

  useEffect(() => {
    if (!rbacSyncNotice) return;
    const timer = setTimeout(() => setRbacSyncNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [rbacSyncNotice]);

  useEffect(() => {
    if (hasSignedOut) {
      return;
    }
    if (meQuery.isError && "status" in (meQuery.error as object)) {
      const errStatus = (meQuery.error as { status?: number }).status;
      if (errStatus === 401) {
        dispatch(clearMfaChallenge());
        dispatch(resetUiContext());
        router.replace(
          `/login?redirect=${encodeURIComponent(pathname || "/app/dashboard")}`,
        );
      }
    }
  }, [
    hasSignedOut,
    meQuery.isError,
    meQuery.error,
    pathname,
    router,
    dispatch,
  ]);

  useEffect(() => {
    if (!me) {
      return;
    }

    if (activeTenantId && !me.tenants.some((t) => t.id === activeTenantId)) {
      dispatch(setActiveTenantId(null));
      dispatch(apiSlice.util.invalidateTags(["Me"]));
      return;
    }

    if (activeTenantId || me.tenants.length === 0) {
      return;
    }

    const isGlobalPlatformAdmin = me.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === "PLATFORM_OWNER" || r.roleCode === "PLATFORM_ADMIN"),
    );
    if (!isGlobalPlatformAdmin || me.tenants.length === 1) {
      dispatch(setActiveTenantId(me.tenants[0]?.id ?? null));
    }
  }, [me, activeTenantId, dispatch]);

  useEffect(() => {
    if (!me) {
      lastTenantSyncRef.current = activeTenantId;
      return;
    }
    if (lastTenantSyncRef.current !== activeTenantId) {
      lastTenantSyncRef.current = activeTenantId;
      dispatch(apiSlice.util.invalidateTags(["Me"]));
    }
  }, [activeTenantId, me, dispatch]);

  const handleLogout = async () => {
    setHasSignedOut(true);
    try {
      await logout().unwrap();
    } catch {
      // Proceed cleanly even if session cookie already expired server-side
    } finally {
      router.replace("/login");
      dispatch(clearMfaChallenge());
      dispatch(markSessionCleared());
      dispatch(resetUiContext());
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

  const displayName =
    me.user.fullName.replace(/\s*\([^)]*\)\s*/g, "").trim() || me.user.fullName;
  const primaryRole = me.roles.map((r) => r.roleCode).join(", ");
  const routeDecision = checkRouteAccess(me, pathname || "/");
  const safeHomeHref = resolvePostLoginRoute({ me });

  return (
    <SidebarProvider defaultOpen>
      <AppSidebar me={me} activeTenantId={activeTenantId} />

      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="h-8 w-8 rounded-lg bg-card hover:bg-card/80 text-foreground" />
            <TenantSwitcher
              tenants={me.tenants}
              isPlatformStaff={me.user.isPlatformStaff}
            />
          </div>

          <div className="flex items-center gap-2">
            <NotificationBellPopover
              isPortal={pathname.startsWith("/portal")}
            />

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
                  <ChevronDown
                    className="h-3.5 w-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="end" className="w-64 p-1.5">
                <DropdownMenuLabel className="space-y-1.5 px-2.5 py-2 font-normal">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {displayName}
                    </span>
                    <StatusBadge
                      status={me.user.mfaVerified ? "ACTIVE" : "PENDING"}
                      label={me.user.mfaEnabled ? "MFA On" : "MFA Off"}
                      className="text-[10px]"
                    />
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {me.user.email}
                  </p>
                  {primaryRole ? (
                    <p className="truncate font-mono text-[10px] text-primary">
                      {primaryRole}
                    </p>
                  ) : null}
                </DropdownMenuLabel>

                <DropdownMenuSeparator />

                <DropdownMenuItem asChild>
                  <Link href="/app/settings/profile" className="cursor-pointer">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tWs("navProfile")}</span>
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuItem asChild>
                  <Link
                    href="/app/settings/security"
                    className="cursor-pointer"
                  >
                    <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tWs("navSecurity")}</span>
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem
                  disabled={isLoggingOut}
                  onSelect={() => void handleLogout()}
                  className="cursor-pointer text-rose-600 focus:bg-rose-50 focus:text-rose-700"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tCommon("signOut")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div className="w-full flex-1 space-y-4 px-4 pb-6 pt-2 sm:px-6">
          {rbacSyncNotice ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-teal-50/90 px-4 py-2.5 text-xs text-teal-900">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{rbacSyncNotice}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => setRbacSyncNotice(null)}
              >
                Dismiss
              </Button>
            </div>
          ) : null}

          {me.mfaEnrollmentRequired ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50/90 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-xs font-semibold text-amber-900">
                    {tWs("mfaBannerTitle")}
                  </p>
                  <p className="text-xs text-amber-800">
                    {tWs("mfaBannerDesc")}
                  </p>
                </div>
              </div>
              <Button
                asChild
                size="sm"
                className="bg-amber-700 text-white hover:bg-amber-800"
              >
                <Link href="/app/settings/security?enrollMfa=1">
                  {tWs("mfaBannerAction")}
                </Link>
              </Button>
            </div>
          ) : null}

          {routeDecision.allowed ? (
            children
          ) : (
            <div className="mx-auto my-8 max-w-lg rounded-2xl bg-card p-6 text-center space-y-3 border border-border/50">
              <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {routeDecision.reason === "MFA_REQUIRED"
                  ? "Two-Factor Authentication Required"
                  : routeDecision.reason === "TENANT_REQUIRED"
                    ? "No Active Workspace Assigned"
                    : "Access Restricted"}
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {routeDecision.reason === "MFA_REQUIRED"
                  ? "Complete TOTP enrollment before navigating to protected workspace modules."
                  : routeDecision.reason === "STAFF_ONLY"
                    ? "This route is restricted to Operix internal staff roles."
                    : routeDecision.reason === "TENANT_REQUIRED"
                      ? "Your account does not currently have an active seller workspace assignment."
                      : "Your current role permissions do not include access to this route."}
              </p>
              {routeDecision.requiredPerms &&
              routeDecision.requiredPerms.length > 0 ? (
                <p className="font-mono text-[11px] text-muted-foreground">
                  Required: {routeDecision.requiredPerms.join(" or ")}
                </p>
              ) : null}
              <div className="pt-1">
                <Button asChild size="sm">
                  <Link href={safeHomeHref}>
                    {routeDecision.reason === "MFA_REQUIRED"
                      ? "Set up TOTP now"
                      : "Return to Allowed Workspace"}
                  </Link>
                </Button>
              </div>
            </div>
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
