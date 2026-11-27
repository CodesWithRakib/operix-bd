'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { AuthMeDto, PermissionKey } from '@operix/contracts';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@operix/ui';
import { BrandIcon } from '../../../components/brand-logo';
import { WORKSPACE_NAV_GROUPS } from '../config/navigation';

interface AppSidebarProps {
  me: AuthMeDto;
}

export function AppSidebar({ me }: AppSidebarProps) {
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
          className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-slate-100/70"
        >
          <BrandIcon size={30} decorative className="rounded-lg" />
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
              {tCommon('brandName')}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {me.user.isPlatformStaff ? 'Operations Workspace' : 'Seller Portal'}
            </p>
          </div>
        </Link>
      </SidebarHeader>

      <SidebarContent className="pb-4">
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

      <SidebarRail />
    </Sidebar>
  );
}
