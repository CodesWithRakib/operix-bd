'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { AlertTriangle, Link2, Megaphone, Plus } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  CreateCampaignSchema,
  type CampaignMetricsDto,
  type CampaignStatus,
  type PermissionKey,
} from '@operix/contracts';
import {
  Badge,
  Button,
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
import { formatMoney, tryParseBdtToMinor } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetLeadsQuery } from '../../crm/api/crm.api';
import {
  useCreateCampaignMutation,
  useGetCampaignsQuery,
  useLinkLeadToCampaignMutation,
} from '../api/marketing.api';

export function CampaignsView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const permissions = new Set<PermissionKey>(
    (meQuery.data?.data.permissions ?? []).map((p) => p.key),
  );
  const canManage = permissions.has('marketing.campaigns.manage');

  const [statusFilter, setStatusFilter] = useState<string>('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'startsAt',
      initialSortOrder: 'desc',
    });
  const [createOpen, setCreateOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [channel, setChannel] = useState('Facebook Ads');
  const [utmCampaign, setUtmCampaign] = useState('');
  const [budgetBdt, setBudgetBdt] = useState('25000');
  const [spendBdt, setSpendBdt] = useState('0');
  const [startsAt, setStartsAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [endsAt, setEndsAt] = useState('');
  const [status, setStatus] = useState<CampaignStatus>('ACTIVE');

  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState('');

  const campaignsQuery = useGetCampaignsQuery({
    page,
    limit: 20,
    status: (statusFilter || undefined) as CampaignStatus | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const leadsQuery = useGetLeadsQuery({ limit: 100 });
  const [createCampaign, { isLoading: isCreating }] = useCreateCampaignMutation();
  const [linkLead, { isLoading: isLinking }] = useLinkLeadToCampaignMutation();

  const report = campaignsQuery.data?.data;
  const campaigns = report?.campaigns ?? [];
  const campaignPagination = report?.pagination;
  const leads = leadsQuery.data?.data ?? [];
  const parsedErr = parseRtkError(campaignsQuery.error);

  const totalLeads = campaigns.reduce((sum, c) => sum + c.leadsCount, 0);
  const totalConverted = campaigns.reduce((sum, c) => sum + c.convertedCount, 0);
  const activeCount = campaigns.filter((c) => c.status === 'ACTIVE').length;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const budgetMinor = tryParseBdtToMinor(budgetBdt);
    const spendMinor = tryParseBdtToMinor(spendBdt);
    if (budgetMinor === null || spendMinor === null) {
      setFormError('Budget and spend must be valid BDT numbers.');
      return;
    }

    const parsed = CreateCampaignSchema.safeParse({
      name,
      channel,
      utmCampaign: utmCampaign.trim() || undefined,
      budgetMinor,
      spendMinor,
      startsAt,
      endsAt: endsAt.trim() || undefined,
      status,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid campaign input.');
      return;
    }

    try {
      await createCampaign({ body: parsed.data }).unwrap();
      setCreateOpen(false);
      setName('');
      setUtmCampaign('');
      setSpendBdt('0');
      setEndsAt('');
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to create campaign.');
    }
  };

  const handleLinkLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    if (!selectedCampaignId || !selectedLeadId) {
      setLinkError('Select both a campaign and a prospect lead.');
      return;
    }
    try {
      await linkLead({ campaignId: selectedCampaignId, leadId: selectedLeadId }).unwrap();
      setLinkOpen(false);
    } catch (err) {
      setLinkError(parseRtkError(err)?.message ?? 'Failed to attribute lead to campaign.');
    }
  };

  const columns: DataTableColumn<CampaignMetricsDto>[] = [
    {
      key: 'name',
      header: 'Campaign',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{row.name}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.channel}
            {row.utmCampaign ? ` • utm: ${row.utmCampaign}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'startsAt',
      header: 'Schedule',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.startsAt} → {row.endsAt ?? 'Ongoing'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'spendMinor',
      header: 'Spend / Budget',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (row) => (
        <div className="space-y-0.5 text-xs tabular-nums">
          <p className="font-medium text-foreground">{formatMoney(row.spendMinor, locale)}</p>
          <p className="text-[11px] text-muted-foreground">
            Budget {formatMoney(row.budgetMinor, locale)}
          </p>
        </div>
      ),
    },
    {
      key: 'funnel',
      header: 'Leads / Won',
      render: (row) => (
        <div className="flex items-center gap-1.5 text-xs tabular-nums">
          <Badge tone="neutral">{row.leadsCount} leads</Badge>
          <Badge tone="success">{row.convertedCount} won</Badge>
        </div>
      ),
    },
    {
      key: 'cac',
      header: 'CAC',
      render: (row) =>
        row.cacMinor === null ? (
          <span className="text-xs text-muted-foreground">— (0 conversions)</span>
        ) : (
          <span className="text-xs font-medium tabular-nums text-foreground">
            {formatMoney(row.cacMinor, locale)}
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Acquisition Campaigns"
        description="Track seller acquisition spend, UTM lead attribution, conversions, and BDT CAC."
        actions={
          <PermissionGate allowed={canManage}>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSelectedCampaignId(campaigns[0]?.id ?? '');
                  setSelectedLeadId(leads[0]?.id ?? '');
                  setLinkError(null);
                  setLinkOpen(true);
                }}
                disabled={campaigns.length === 0 || leads.length === 0}
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Attribute Lead</span>
              </Button>
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Campaign</span>
              </Button>
            </div>
          </PermissionGate>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Campaigns"
          value={campaignPagination?.total ?? campaigns.length}
          icon={<Megaphone className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard label="Active Now" value={activeCount} />
        <StatCard label="Attributed Leads" value={totalLeads} />
        <StatCard label="Converted Won" value={totalConverted} />
      </div>

      {report && report.unattributedLeadsCount > 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border-0 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              <strong>{report.unattributedLeadsCount}</strong> prospect lead
              {report.unattributedLeadsCount === 1 ? ' has' : 's have'} no campaign attribution
              yet — attribution reports may undercount blended CAC.
            </span>
          </div>
          {canManage && campaigns.length > 0 && leads.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSelectedCampaignId(campaigns[0]?.id ?? '');
                setSelectedLeadId(leads[0]?.id ?? '');
                setLinkOpen(true);
              }}
            >
              Link Lead
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search campaigns"
          className="h-8 w-56 text-xs"
          placeholder="Search campaign, channel, UTM..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Label htmlFor="campaign-status-filter" className="text-xs text-muted-foreground">
          Status:
        </Label>
        <SelectField
          id="campaign-status-filter"
          size="sm"
          className="w-44"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'PLANNED', label: 'Planned' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'PAUSED', label: 'Paused' },
            { value: 'COMPLETED', label: 'Completed' },
          ]}
        />
      </div>

      <DataTable
        data={campaigns}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={campaignsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void campaignsQuery.refetch()}
        emptyTitle="No acquisition campaigns yet"
        emptyDescription="Create a campaign to start tracking Facebook/Instagram ad spend and CAC."
        sorting={sorting}
        pagination={
          campaignPagination
            ? {
                page: campaignPagination.page,
                totalPages: campaignPagination.totalPages,
                total: campaignPagination.total,
                onPageChange: setPage,
              }
            : null
        }
      />

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>New Acquisition Campaign</SheetTitle>
            <SheetDescription>
              Budget and spend values are entered in BDT and stored in minor paisa units.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="camp-name">Campaign Name</Label>
                <Input
                  id="camp-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Dhaka F-Commerce Q4 Push"
                  required
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="camp-channel">Channel</Label>
                  <Input
                    id="camp-channel"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value)}
                    placeholder="Facebook Ads"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="camp-utm">UTM Campaign (Optional)</Label>
                  <Input
                    id="camp-utm"
                    value={utmCampaign}
                    onChange={(e) => setUtmCampaign(e.target.value)}
                    placeholder="dhaka_fcommerce_q4"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="camp-budget">Budget (BDT)</Label>
                  <Input
                    id="camp-budget"
                    value={budgetBdt}
                    onChange={(e) => setBudgetBdt(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="camp-spend">Current Spend (BDT)</Label>
                  <Input
                    id="camp-spend"
                    value={spendBdt}
                    onChange={(e) => setSpendBdt(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="camp-start">Starts At</Label>
                  <Input
                    id="camp-start"
                    type="date"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="camp-end">Ends At</Label>
                  <Input
                    id="camp-end"
                    type="date"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="camp-status">Status</Label>
                  <SelectField
                    id="camp-status"
                    value={status}
                    onValueChange={(v) => setStatus(v as CampaignStatus)}
                    options={[
                      { value: 'DRAFT', label: 'Draft' },
                      { value: 'ACTIVE', label: 'Active' },
                      { value: 'PAUSED', label: 'Paused' },
                      { value: 'ENDED', label: 'Ended' },
                    ]}
                  />
                </div>
              </div>

              {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isCreating}>
                {isCreating ? 'Creating...' : 'Create Campaign'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Sheet open={linkOpen} onOpenChange={setLinkOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Attribute Prospect Lead</SheetTitle>
            <SheetDescription>
              Link a prospect lead to an acquisition campaign for CAC tracking.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={(e) => void handleLinkLead(e)} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="link-campaign-id">Campaign</Label>
                <SelectField
                  id="link-campaign-id"
                  value={selectedCampaignId}
                  onValueChange={setSelectedCampaignId}
                  placeholder="Select campaign..."
                  options={campaigns.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${c.channel})`,
                  }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="link-lead-id">Prospect Lead</Label>
                <SelectField
                  id="link-lead-id"
                  value={selectedLeadId}
                  onValueChange={setSelectedLeadId}
                  placeholder="Select lead..."
                  options={leads.map((l) => ({
                    value: l.id,
                    label: `${l.businessName} (${l.stage})`,
                  }))}
                />
              </div>

              {linkError ? <p className="text-xs text-rose-700">{linkError}</p> : null}
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setLinkOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isLinking}>
                {isLinking ? 'Linking...' : 'Link Lead'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
