'use client';

import { useTranslations } from 'next-intl';
import { Building2, Check, ChevronsUpDown } from 'lucide-react';
import type { AuthTenantAccessDto } from '@operix/contracts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  StatusBadge,
} from '@operix/ui';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';

interface TenantSwitcherProps {
  tenants: readonly AuthTenantAccessDto[];
  isPlatformStaff: boolean;
}

export function TenantSwitcher({ tenants, isPlatformStaff }: TenantSwitcherProps) {
  const tCommon = useTranslations('common');
  const dispatch = useAppDispatch();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);

  if (tenants.length === 0) {
    return null;
  }

  const activeTenant = tenants.find((t) => t.id === activeTenantId) ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id="workspace-tenant-select"
          variant="ghost"
          size="sm"
          className="h-8 max-w-[230px] justify-between gap-2 rounded-lg bg-card px-2.5 text-xs hover:bg-card/80"
          title="Active workspace tenant"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate font-medium text-foreground">
              {activeTenant ? activeTenant.name : tCommon('platformScopeAll')}
            </span>
          </span>
          <span className="sr-only"> (Active workspace tenant)</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Workspace Context</DropdownMenuLabel>
        {isPlatformStaff ? (
          <>
            <DropdownMenuItem onSelect={() => dispatch(setActiveTenantId(null))}>
              <span className="flex-1 truncate">{tCommon('platformScopeAll')}</span>
              {activeTenantId === null ? (
                <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              ) : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}

        {tenants.map((tenant) => (
          <DropdownMenuItem
            key={tenant.id}
            onSelect={() => dispatch(setActiveTenantId(tenant.id))}
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-foreground">{tenant.name}</span>
              <span className="truncate text-[10px] text-muted-foreground">{tenant.slug}</span>
            </div>
            <StatusBadge status={tenant.status} className="text-[10px]" />
            {activeTenantId === tenant.id ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
