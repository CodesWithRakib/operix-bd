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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  NativeSelect,
  PageHeader,
  PermissionGate,
  StatCard,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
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

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [initialStatus, setInitialStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [autoRenew, setAutoRenew] = useState(true);

  const subsQuery = useGetSubscriptionsQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as SubscriptionStatus | undefined,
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
        <div className="rounded-md border border-rose-500/40 bg-rose-50/70 px-3 py-2 text-xs text-rose-800">
          {bannerError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="sub-status-filter" className="text-xs text-muted-foreground">
          Status:
        </Label>
        <NativeSelect
          id="sub-status-filter"
          className="h-8 w-44 text-xs"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="PENDING_PAYMENT">Pending Payment</option>
          <option value="TRIAL">Trial</option>
          <option value="ACTIVE">Active</option>
          <option value="PAST_DUE">Past Due</option>
          <option value="GRACE">Grace</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="EXPIRED">Expired</option>
        </NativeSelect>
      </div>

      <DataTable
        data={rows}
        columns={columns}
        getRowKey={(row) => row.id}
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

      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign or Switch Client Plan</DialogTitle>
            <DialogDescription>
              Replaces any open subscription period for the selected client organization.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAssignSubmit(e)} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="sub-client">Client Organization</Label>
              <NativeSelect
                id="sub-client"
                value={selectedTenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                required
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.status})
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1">
              <Label htmlFor="sub-plan">Target Plan</Label>
              <NativeSelect
                id="sub-plan"
                value={selectedPlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                required
              >
                {activePlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatMoney(p.monthlyPriceMinor, locale)} / mo
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="sub-cycle">Billing Cycle</Label>
                <NativeSelect
                  id="sub-cycle"
                  value={billingCycle}
                  onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
                >
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="YEARLY">Yearly</option>
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sub-status">Initial State</Label>
                <NativeSelect
                  id="sub-status"
                  value={initialStatus}
                  onChange={(e) => setInitialStatus(e.target.value as SubscriptionStatus)}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="TRIAL">Trial</option>
                  <option value="PENDING_PAYMENT">Pending Payment</option>
                </NativeSelect>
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

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAssignOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSwitching}>
                {isSwitching ? 'Applying...' : 'Save Subscription'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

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
