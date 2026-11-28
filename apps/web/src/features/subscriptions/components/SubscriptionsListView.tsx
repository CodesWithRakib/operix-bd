'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { CreditCard, Plus, RefreshCw } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  CreateSubscriptionSchema,
  type BillingCycle,
  type PermissionKey,
  type SubscriptionDto,
  type SubscriptionStatus,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Input,
  Label,
  PageHeader,
  PermissionGate,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatCard,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetClientsQuery } from '../../clients/api/clients.api';
import {
  useChangeSubscriptionStateMutation,
  useCreateOrSwitchSubscriptionMutation,
  useGetPlansQuery,
  useGetSubscriptionsQuery,
  useRenewSubscriptionMutation,
} from '../api/subscriptions.api';

type PendingAction = {
  subscription: SubscriptionDto;
  action: 'suspend' | 'activate' | 'cancel';
};

export function SubscriptionsListView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const permissions = new Set<PermissionKey>(
    (meQuery.data?.data.permissions ?? []).map((p) => p.key),
  );
  const canManage = permissions.has('subscriptions.manage');
  const canSuspend = permissions.has('subscriptions.suspend');

  const [statusFilter, setStatusFilter] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [initialStatus, setInitialStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [autoRenew, setAutoRenew] = useState(true);

  const subsQuery = useGetSubscriptionsQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as SubscriptionStatus | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const plansQuery = useGetPlansQuery({ activeOnly: true, limit: 50 });
  const clientsQuery = useGetClientsQuery({ limit: 50 });

  const [createOrSwitch, { isLoading: isSwitching }] = useCreateOrSwitchSubscriptionMutation();
  const [renewSub, { isLoading: isRenewing }] = useRenewSubscriptionMutation();
  const [changeState, { isLoading: isChangingState }] = useChangeSubscriptionStateMutation();

  const rows = subsQuery.data?.data ?? [];
  const pagination = subsQuery.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const activePlans = plansQuery.data?.data ?? [];
  const clients = clientsQuery.data?.data ?? [];
  const parsedErr = parseRtkError(subsQuery.error);

  const activeCount = rows.filter((s) => s.status === 'ACTIVE').length;
  const pastDueOrGrace = rows.filter(
    (s) => s.status === 'PAST_DUE' || s.status === 'GRACE' || s.status === 'SUSPENDED',
  ).length;
  const pageMrrMinor = rows
    .filter((s) => s.status === 'ACTIVE' || s.status === 'TRIAL')
    .reduce((sum, s) => sum + s.monthlyPriceMinor, 0);

  const handleOpenAssign = () => {
    setFormError(null);
    setSelectedTenantId(clients[0]?.id ?? '');
    setSelectedPlanId(activePlans[0]?.id ?? '');
    setBillingCycle('MONTHLY');
    setInitialStatus('ACTIVE');
    setAutoRenew(true);
    setAssignOpen(true);
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedTenantId) {
      setFormError('Select a client organization.');
      return;
    }

    const parsed = CreateSubscriptionSchema.safeParse({
      planId: selectedPlanId,
      billingCycle,
      status: initialStatus,
      autoRenew,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid subscription input.');
      return;
    }

    try {
      await createOrSwitch({
        tenantId: selectedTenantId,
        body: parsed.data,
      }).unwrap();
      setAssignOpen(false);
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to assign or switch subscription.');
    }
  };

  const handleRenew = async (row: SubscriptionDto) => {
    setBannerError(null);
    try {
      await renewSub({
        tenantId: row.tenantId,
        subscriptionId: row.id,
      }).unwrap();
    } catch (err) {
      setBannerError(parseRtkError(err)?.message ?? 'Failed to renew subscription cycle.');
    }
  };

  const handleConfirmAction = async (reason: string) => {
    if (!pendingAction) return;
    setBannerError(null);
    try {
      await changeState({
        tenantId: pendingAction.subscription.tenantId,
        subscriptionId: pendingAction.subscription.id,
        action: pendingAction.action,
        body: { reason },
      }).unwrap();
      setPendingAction(null);
    } catch (err) {
      setBannerError(parseRtkError(err)?.message ?? 'Failed to update subscription status.');
      setPendingAction(null);
    }
  };

  const columns: DataTableColumn<SubscriptionDto>[] = [
    {
      key: 'client',
      header: 'Client Organization',
      render: (row) => (
        <div className="space-y-0.5">
          <Link
            href={`/app/clients/${row.tenantId}`}
            className="font-medium text-primary hover:underline"
          >
            {row.tenantName ?? row.tenantId.slice(0, 8)}
          </Link>
          {row.tenantSlug ? (
            <p className="font-mono text-[11px] text-muted-foreground">{row.tenantSlug}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'plan',
      header: 'Plan',
      render: (row) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{row.planName}</p>
          <p className="font-mono text-[11px] text-muted-foreground">{row.planCode}</p>
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Monthly BDT',
      sortable: true,
      sortKey: 'monthlyPriceMinor',
      render: (row) => (
        <div className="space-y-0.5 text-xs tabular-nums">
          <p className="font-medium text-foreground">{formatMoney(row.monthlyPriceMinor, locale)}</p>
          <p className="text-[11px] text-muted-foreground">{row.billingCycle}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <StatusBadge status={row.status} />
          <Badge tone="neutral" className="w-fit text-[10px]">
            {row.autoRenew ? 'Auto-renew' : 'Manual'}
          </Badge>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Current Period',
      sortable: true,
      sortKey: 'currentPeriodEnd',
      render: (row) => (
        <div className="space-y-0.5 text-[11px] text-muted-foreground">
          <p>Start: {formatDhakaDateTime(row.currentPeriodStart, locale)}</p>
          <p>End: {formatDhakaDateTime(row.currentPeriodEnd, locale)}</p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <PermissionGate
          allowed={canManage || canSuspend}
          fallback={<span className="text-[11px] text-muted-foreground">Read only</span>}
        >
          <div className="flex flex-wrap items-center gap-1">
            {canManage && row.status !== 'CANCELLED' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={isRenewing}
                onClick={() => void handleRenew(row)}
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Renew</span>
              </Button>
            ) : null}
            {canSuspend && (row.status === 'ACTIVE' || row.status === 'TRIAL' || row.status === 'GRACE') ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPendingAction({ subscription: row, action: 'suspend' })}
              >
                Suspend
              </Button>
            ) : null}
            {canManage && (row.status === 'SUSPENDED' || row.status === 'PAST_DUE' || row.status === 'GRACE') ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setPendingAction({ subscription: row, action: 'activate' })}
              >
                Activate
              </Button>
            ) : null}
            {canSuspend && row.status !== 'CANCELLED' ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setPendingAction({ subscription: row, action: 'cancel' })}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </PermissionGate>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Client Subscriptions"
        description="Manage seller plans, renewals, billing cycles, grace/suspension lifecycles, and active MRR."
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link href="/app/subscriptions/plans">Plan Catalog</Link>
            </Button>
            <PermissionGate allowed={canManage}>
              <Button
                size="sm"
                onClick={handleOpenAssign}
                disabled={clients.length === 0 || activePlans.length === 0}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Assign / Switch Plan</span>
              </Button>
            </PermissionGate>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Active Subscriptions (Page)"
          value={activeCount}
          icon={<CreditCard className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard label="At-Risk / Suspended (Page)" value={pastDueOrGrace} />
        <StatCard label="Active Recurring Value (Page)" value={formatMoney(pageMrrMinor, locale)} />
      </div>

      {bannerError ? (
        <div className="rounded-xl border-0 bg-rose-50/80 px-3 py-2 text-xs text-rose-800">
          {bannerError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search subscriptions"
          placeholder="Search tenant or plan..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-56 text-xs"
        />
        <Label htmlFor="sub-status-filter" className="text-xs text-muted-foreground">
          Status:
        </Label>
        <SelectField
          id="sub-status-filter"
          size="sm"
          className="w-44"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'DRAFT', label: 'Draft' },
            { value: 'PENDING_PAYMENT', label: 'Pending Payment' },
            { value: 'TRIAL', label: 'Trial' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'PAST_DUE', label: 'Past Due' },
            { value: 'GRACE', label: 'Grace' },
            { value: 'SUSPENDED', label: 'Suspended' },
            { value: 'CANCELLED', label: 'Cancelled' },
            { value: 'EXPIRED', label: 'Expired' },
          ]}
        />
      </div>

      <DataTable
        data={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        sorting={sorting}
        isLoading={subsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void subsQuery.refetch()}
        emptyTitle="No subscriptions found"
        emptyDescription="Assign a subscription plan to an onboarded client organization."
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

      <Sheet open={assignOpen} onOpenChange={setAssignOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Assign or Switch Client Plan</SheetTitle>
            <SheetDescription>
              Replaces any open subscription period for the selected client organization.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={(e) => void handleAssignSubmit(e)} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="sub-client">Client Organization</Label>
                <SelectField
                  id="sub-client"
                  value={selectedTenantId}
                  onValueChange={setSelectedTenantId}
                  placeholder="Select client..."
                  options={clients.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${c.status})`,
                  }))}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="sub-plan">Target Plan</Label>
                <SelectField
                  id="sub-plan"
                  value={selectedPlanId}
                  onValueChange={setSelectedPlanId}
                  placeholder="Select plan..."
                  options={activePlans.map((p) => ({
                    value: p.id,
                    label: `${p.name} — ${formatMoney(p.monthlyPriceMinor, locale)} / mo`,
                  }))}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="sub-cycle">Billing Cycle</Label>
                  <SelectField
                    id="sub-cycle"
                    value={billingCycle}
                    onValueChange={(v) => setBillingCycle(v as BillingCycle)}
                    options={[
                      { value: 'MONTHLY', label: 'Monthly' },
                      { value: 'QUARTERLY', label: 'Quarterly' },
                      { value: 'YEARLY', label: 'Yearly' },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sub-status">Initial State</Label>
                  <SelectField
                    id="sub-status"
                    value={initialStatus}
                    onValueChange={(v) => setInitialStatus(v as SubscriptionStatus)}
                    options={[
                      { value: 'ACTIVE', label: 'Active' },
                      { value: 'TRIAL', label: 'Trial' },
                      { value: 'PENDING_PAYMENT', label: 'Pending Payment' },
                    ]}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <Checkbox
                  id="sub-autorenew"
                  checked={autoRenew}
                  onCheckedChange={(checked) => setAutoRenew(Boolean(checked))}
                />
                <Label htmlFor="sub-autorenew" className="text-xs font-normal">
                  Enable automatic cycle renewal
                </Label>
              </div>

              {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAssignOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSwitching}>
                {isSwitching ? 'Applying...' : 'Save Subscription'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={
          pendingAction?.action === 'suspend'
            ? `Suspend ${pendingAction.subscription.tenantName ?? 'client'} subscription?`
            : pendingAction?.action === 'cancel'
              ? `Cancel ${pendingAction.subscription.tenantName ?? 'client'} subscription?`
              : `Activate ${pendingAction?.subscription.tenantName ?? 'client'} subscription?`
        }
        description={
          pendingAction?.action === 'cancel'
            ? 'Cancellation is terminal for this subscription record and blocks gated operational entitlements.'
            : 'All subscription lifecycle transitions are recorded in the immutable audit log.'
        }
        confirmLabel={
          pendingAction?.action === 'suspend'
            ? 'Suspend Subscription'
            : pendingAction?.action === 'cancel'
              ? 'Cancel Subscription'
              : 'Activate Subscription'
        }
        variant={pendingAction?.action === 'cancel' ? 'destructive' : 'default'}
        requireReason
        isSubmitting={isChangingState}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
