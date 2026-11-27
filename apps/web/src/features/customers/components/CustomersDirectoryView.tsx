'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Search, ShieldCheck } from 'lucide-react';
import type { ChannelType, PermissionKey } from '@operix/contracts';
import {
  Badge,
  Card,
  CardContent,
  Input,
  PageHeader,
  PermissionGate,
  SelectField,
  StatCard,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetCustomersQuery } from '../api/customers.api';
import { CustomerDrawer } from './CustomerDrawer';
import { CustomerTable } from './CustomerTable';

export function CustomersDirectoryView({ mode }: { mode: 'staff' | 'portal' }) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';
  const activeTenant = me?.tenants.find((t) => t.id === resolvedTenantId) ?? null;

  const permissions = new Set<PermissionKey>(
    (me?.permissions ?? []).map((p) => p.key),
  );
  const canCreate = permissions.has('customers.create');
  const canRevealPii = permissions.has('customers.pii.unmasked');

  const [channelFilter, setChannelFilter] = useState<ChannelType | ''>('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const query = useGetCustomersQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 20,
      search: debouncedSearch.trim() || undefined,
      channel: channelFilter || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !resolvedTenantId },
  );

  const items = query.data?.data ?? [];
  const pagination = query.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const parsedErr = parseRtkError(query.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'portal' ? 'Customer Directory' : 'Customer Profiles (Encrypted CRM)'}
        description="Search buyer profiles by name or exact BD phone (HMAC blind-index) with role-based PII masking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'staff' && (me?.tenants.length ?? 0) > 0 ? (
              <SelectField
                aria-label="Filter customer tenant"
                value={resolvedTenantId}
                onValueChange={(v) => {
                  dispatch(setActiveTenantId(v || null));
                  setPage(1);
                }}
                options={(me?.tenants ?? []).map((t) => ({ value: t.id, label: t.name }))}
                className="w-52"
              />
            ) : null}
            <PermissionGate allowed={canCreate && Boolean(resolvedTenantId)}>
              <CustomerDrawer
                tenantId={resolvedTenantId}
                onCreated={(customerId) => {
                  if (mode === 'staff') {
                    router.push(`/app/operations/customers/${customerId}`);
                  }
                }}
              />
            </PermissionGate>
          </div>
        }
      />

      {!resolvedTenantId && !meQuery.isLoading ? (
        <Card>
          <CardContent className="flex items-center gap-2.5 py-6 text-xs text-muted-foreground">
            <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>
              No client organization is currently assigned to your workspace account. Ask an
              Operations Manager to assign a client tenant first.
            </span>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Active Seller Scope"
              value={activeTenant?.name ?? 'Tenant'}
              hint={activeTenant?.slug}
              icon={<Building2 className="h-4 w-4" aria-hidden="true" />}
            />
            <StatCard
              label="Matching Customers"
              value={offsetMeta?.total ?? items.length}
              hint="Duplicate phones blocked via HMAC hash"
            />
            <StatCard
              label="PII Access Posture"
              value={
                <Badge tone={canRevealPii ? 'success' : 'warning'}>
                  {canRevealPii ? 'PERM-031 Audited Reveal' : 'Masked Only'}
                </Badge>
              }
              icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-56 max-w-sm">
              <Search
                className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                aria-label="Search customers by name or BD phone"
                placeholder="Name, district, or exact 01XXXXXXXXX..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-8"
              />
            </div>

            <SelectField
              aria-label="Filter by channel"
              value={channelFilter}
              onValueChange={(v) => {
                setChannelFilter((v || '') as ChannelType | '');
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Channels' },
                { value: 'MESSENGER', label: 'Facebook Messenger' },
                { value: 'INSTAGRAM', label: 'Instagram DM' },
                { value: 'WHATSAPP', label: 'WhatsApp Business' },
                { value: 'WEBSITE_CHAT', label: 'Website Live Chat' },
              ]}
              className="w-48"
            />
          </div>

          <CustomerTable
            tenantId={resolvedTenantId}
            customers={items}
            sorting={sorting}
            isLoading={query.isLoading}
            isForbidden={parsedErr?.status === 403}
            errorMessage={parsedErr?.message ?? null}
            requestId={parsedErr?.requestId ?? null}
            onRetry={() => void query.refetch()}
            onSelectCustomer={(customer) => {
              if (mode === 'staff') {
                router.push(`/app/operations/customers/${customer.id}`);
              }
            }}
            pagination={
              offsetMeta
                ? {
                    page: offsetMeta.page,
                    totalPages: offsetMeta.totalPages,
                    total: offsetMeta.total,
                    onPageChange: setPage,
                  }
                : null
            }
          />
        </>
      )}
    </div>
  );
}
