'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LogOut } from 'lucide-react';
import type { AuthMeDto, PermissionKey } from '@operix/contracts';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  StatusBadge,
} from '@operix/ui';
import { WORKSPACE_NAV_GROUPS } from '../config/navigation';

interface AppSidebarProps {
  me: AuthMeDto;
  onLogout: () => void;
  isLoggingOut: boolean;
}

export function AppSidebar({ me, onLogout, isLoggingOut }: AppSidebarProps) {
  const pathname = usePathname();
  const tCommon = useTranslations('common');
  const tWs = useTranslations('workspace');

  const permSet = new Set<PermissionKey>(me.permissions.map((p) => p.key));

  const visibleGroups = WORKSPACE_NAV_GROUPS.map((group) => {
    const items = group.items.filter((item) => {
      if (me.user.isPlatformStaff) {
        if (item.href.startsWith('/portal') && me.tenants.length === 0) {
          return false;
        }
      } else {
        if (item.staffOnly || !item.clientAllowed) {
          return false;
        }
      }

      if (item.requiredPerm && !permSet.has(item.requiredPerm)) {
        return false;
      }
      return true;
    });

    return { ...group, items };
  }).filter((g) => g.items.length > 0);

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader>
        <Link
          href={me.user.isPlatformStaff ? '/app/dashboard' : '/portal/dashboard'}
          className="flex items-center gap-2.5 rounded-md px-1 py-1 hover:bg-sidebar-accent/70"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
            OX
          </span>
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="truncate text-xs font-semibold text-sidebar-foreground">
              {tCommon('brandName')}
            </p>
            <p className="truncate text-[10px] text-muted-foreground">
              {me.user.isPlatformStaff ? 'Operations Workspace' : 'Seller Portal'}
            </p>
          </div>
        </Link>
      </SidebarHeader>

      <SidebarContent>
        {visibleGroups.map((group) => (
          <SidebarGroup key={group.id}>
            <SidebarGroupLabel>{tWs(group.labelKey)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.href ||
                    (item.href !== '/app/subscriptions' &&
                      pathname.startsWith(`${item.href}/`));
                  const label = tWs(item.labelKey);

                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton asChild isActive={active} tooltip={label}>
                        <Link href={item.href}>
                          <Icon aria-hidden="true" />
                          <span>{label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <div className="flex items-center justify-between gap-2 rounded-md border border-sidebar-border/60 bg-muted/30 px-2 py-1.5 group-data-[collapsible=icon]:hidden">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-foreground">{me.user.fullName}</p>
            <p className="truncate text-[10px] text-muted-foreground">
              {me.roles.map((r) => r.roleCode).join(', ')}
            </p>
          </div>
          <StatusBadge
            status={me.user.mfaVerified ? 'ACTIVE' : 'PENDING'}
            label={me.user.mfaEnabled ? 'MFA On' : 'MFA Off'}
            className="text-[10px]"
          />
        </div>

        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={onLogout}
              disabled={isLoggingOut}
              tooltip={tCommon('signOut')}
            >
              <LogOut aria-hidden="true" />
              <span>{tCommon('signOut')}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
