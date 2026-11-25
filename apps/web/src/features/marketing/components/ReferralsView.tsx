'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { Plus, Share2 } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  CreateReferralSchema,
  type PermissionKey,
  type ReferralDto,
  type ReferralRewardStatus,
} from '@operix/contracts';
import {
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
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
import { formatMoney, tryParseBdtToMinor } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetClientsQuery } from '../../clients/api/clients.api';
import { useGetLeadsQuery } from '../../crm/api/crm.api';
import { useCreateReferralMutation, useGetReferralsQuery } from '../api/marketing.api';

export function ReferralsView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const permissions = new Set<PermissionKey>(
    (meQuery.data?.data.permissions ?? []).map((p) => p.key),
  );
  const canManage = permissions.has('marketing.campaigns.manage');

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [referrerTenantId, setReferrerTenantId] = useState('');
  const [referrerName, setReferrerName] = useState('');
  const [referredLeadId, setReferredLeadId] = useState('');
  const [rewardBdt, setRewardBdt] = useState('2000');
  const [rewardStatus, setRewardStatus] = useState<ReferralRewardStatus>('PENDING');

  const referralsQuery = useGetReferralsQuery({
    page,
    limit: 20,
    rewardStatus: (statusFilter || undefined) as ReferralRewardStatus | undefined,
  });
  const leadsQuery = useGetLeadsQuery({ limit: 100 });
  const clientsQuery = useGetClientsQuery({ limit: 50 });
  const [createReferral, { isLoading: isCreating }] = useCreateReferralMutation();

  const rows = referralsQuery.data?.data ?? [];
  const pagination = referralsQuery.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const leads = leadsQuery.data?.data ?? [];
  const clients = clientsQuery.data?.data ?? [];
  const parsedErr = parseRtkError(referralsQuery.error);

  const totalPendingMinor = rows
    .filter((r) => r.rewardStatus === 'PENDING' || r.rewardStatus === 'ELIGIBLE')
    .reduce((sum, r) => sum + r.rewardAmountMinor, 0);

  const handleOpenCreate = () => {
    setFormError(null);
    setReferredLeadId(leads[0]?.id ?? '');
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const rewardAmountMinor = tryParseBdtToMinor(rewardBdt);
    if (rewardAmountMinor === null) {
      setFormError('Reward amount must be a valid BDT value.');
      return;
    }

    const parsed = CreateReferralSchema.safeParse({
      referrerTenantId: referrerTenantId || undefined,
      referrerName,
      referredLeadId,
      rewardAmountMinor,
      rewardStatus,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid referral payload.');
      return;
    }

    try {
      await createReferral({ body: parsed.data }).unwrap();
      setCreateOpen(false);
      setReferrerName('');
      setReferrerTenantId('');
      setRewardBdt('2000');
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to record referral.');
    }
  };

  const columns: DataTableColumn<ReferralDto>[] = [
    {
      key: 'referrer',
      header: 'Referrer',
      render: (row) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{row.referrerName}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.referrerTenantName ? `Client: ${row.referrerTenantName}` : 'Partner / External'}
          </p>
        </div>
      ),
    },
    {
      key: 'lead',
      header: 'Referred Prospect',
      render: (row) => (
        <div className="flex items-center gap-2">
          <Link
            href={`/app/crm/leads/${row.referredLeadId}`}
            className="font-medium text-primary hover:underline"
          >
            {row.referredBusinessName}
          </Link>
          <StatusBadge status={row.referredLeadStage} />
        </div>
      ),
    },
    {
      key: 'reward',
      header: 'Reward Amount',
      render: (row) => (
        <span className="font-medium tabular-nums text-foreground">
          {formatMoney(row.rewardAmountMinor, locale)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Reward Status',
      render: (row) => <StatusBadge status={row.rewardStatus} />,
    },
    {
      key: 'created',
      header: 'Recorded',
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {formatDhakaDateTime(row.createdAt, locale)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Partner & Client Referrals"
        description="Track client referrals, prospect conversion progress, and BDT referral rewards."
        actions={
          <PermissionGate allowed={canManage}>
            <Button size="sm" onClick={handleOpenCreate} disabled={leads.length === 0}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Record Referral</span>
            </Button>
          </PermissionGate>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Total Referrals"
          value={offsetMeta?.total ?? rows.length}
          icon={<Share2 className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label="Open Reward Exposure"
          value={formatMoney(totalPendingMinor, locale)}
        />
        <StatCard
          label="Paid Rewards (Page)"
          value={rows.filter((r) => r.rewardStatus === 'PAID').length}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="referral-status-filter" className="text-xs text-muted-foreground">
          Reward Status:
        </Label>
        <NativeSelect
          id="referral-status-filter"
          className="h-8 w-44 text-xs"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="ELIGIBLE">Eligible</option>
          <option value="PAID">Paid</option>
          <option value="CANCELLED">Cancelled</option>
        </NativeSelect>
      </div>

      <DataTable
        data={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={referralsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void referralsQuery.refetch()}
        emptyTitle="No referrals recorded"
        emptyDescription="Record partner or seller referrals linked to CRM prospect leads."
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Client Referral</DialogTitle>
            <DialogDescription>
              Associate an existing prospect lead with a referrer partner or seller client.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="ref-tenant">Referrer Client Organization (Optional)</Label>
              <NativeSelect
                id="ref-tenant"
                value={referrerTenantId}
                onChange={(e) => {
                  const id = e.target.value;
                  setReferrerTenantId(id);
                  const matched = clients.find((c) => c.id === id);
                  if (matched && !referrerName.trim()) {
                    setReferrerName(matched.name);
                  }
                }}
              >
                <option value="">External Partner / Individual</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1">
              <Label htmlFor="ref-name">Referrer Name</Label>
              <Input
                id="ref-name"
                value={referrerName}
                onChange={(e) => setReferrerName(e.target.value)}
                placeholder="Jamuna Fashions Ltd."
                required
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="ref-lead">Referred Prospect Lead</Label>
              <NativeSelect
                id="ref-lead"
                value={referredLeadId}
                onChange={(e) => setReferredLeadId(e.target.value)}
                required
              >
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.businessName} ({l.stage})
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ref-reward">Reward (BDT)</Label>
                <Input
                  id="ref-reward"
                  value={rewardBdt}
                  onChange={(e) => setRewardBdt(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ref-status">Status</Label>
                <NativeSelect
                  id="ref-status"
                  value={rewardStatus}
                  onChange={(e) => setRewardStatus(e.target.value as ReferralRewardStatus)}
                >
                  <option value="PENDING">Pending</option>
                  <option value="ELIGIBLE">Eligible</option>
                  <option value="PAID">Paid</option>
                  <option value="CANCELLED">Cancelled</option>
                </NativeSelect>
              </div>
            </div>

            {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isCreating}>
                {isCreating ? 'Saving...' : 'Save Referral'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
