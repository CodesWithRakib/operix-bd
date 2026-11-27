'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { useLocale } from 'next-intl';
import { Plus } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  CreateProposalSchema,
  type CreateProposalDto,
  type ProposalDto,
  type ProposalStatus,
} from '@operix/contracts';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Input,
  Label,
  PageHeader,
  SelectField,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatMoney } from '../../../lib/money';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetPlansQuery } from '../../subscriptions/api/subscriptions.api';
import {
  useCreateProposalMutation,
  useGetLeadsQuery,
  useGetProposalsQuery,
  useUpdateProposalStatusMutation,
} from '../api/crm.api';

export function ProposalsView() {
  const locale = useLocale() as SupportedLocale;
  const [statusFilter, setStatusFilter] = useState<ProposalStatus | ''>('');
  const [open, setOpen] = useState(false);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const query = useGetProposalsQuery({
    page,
    limit: 20,
    status: statusFilter || undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const leadsQuery = useGetLeadsQuery({ limit: 50 });
  const plansQuery = useGetPlansQuery({ activeOnly: true });
  const [createProposal, { isLoading: isCreating }] = useCreateProposalMutation();
  const [updateStatus] = useUpdateProposalStatusMutation();

  const form = useForm<CreateProposalDto>({
    resolver: zodResolver(CreateProposalSchema) as never,
    defaultValues: {
      leadId: '',
      planId: undefined,
      proposedMonthlyFeeMinor: 1450000,
      scopeSummary: '',
      status: 'DRAFT',
      validUntil: '',
    },
  });

  const handleSubmit = async (values: CreateProposalDto) => {
    await createProposal({
      body: {
        ...values,
        planId: values.planId || undefined,
        validUntil: values.validUntil || undefined,
      },
    }).unwrap();
    setOpen(false);
    form.reset();
  };

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;

  const columns: DataTableColumn<ProposalDto>[] = [
    {
      key: 'lead',
      header: 'Prospect Lead',
      render: (row) => (
        <div>
          <p className="font-medium text-foreground">{row.leadBusinessName ?? row.leadId}</p>
          <p className="text-[11px] text-muted-foreground">Version v{row.version}</p>
        </div>
      ),
    },
    {
      key: 'fee',
      header: 'Proposed Monthly Fee',
      sortable: true,
      sortKey: 'proposedMonthlyFeeMinor',
      render: (row) => (
        <span className="font-medium tabular-nums">
          {formatMoney(row.proposedMonthlyFeeMinor, locale)}
        </span>
      ),
    },
    {
      key: 'plan',
      header: 'Target Plan',
      render: (row) => <span>{row.planName ?? 'Custom Scope'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          {row.status === 'DRAFT' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void updateStatus({ proposalId: row.id, body: { status: 'SENT' } })}
            >
              Mark Sent
            </Button>
          ) : null}
          {row.status === 'SENT' ? (
            <Button
              size="sm"
              onClick={() =>
                void updateStatus({ proposalId: row.id, body: { status: 'ACCEPTED' } })
              }
            >
              Accept
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Commercial Proposals"
        description="Versioned BDT poysha commercial offers tied directly to CRM prospect leads."
        actions={
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create Proposal</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>Create Proposal</SheetTitle>
                <SheetDescription>Versions auto-increment safely per lead.</SheetDescription>
              </SheetHeader>
              <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-1 flex-col gap-3 px-4 py-2">
                <div className="space-y-1">
                  <Label htmlFor="prop-lead">Lead</Label>
                  <Controller
                    control={form.control}
                    name="leadId"
                    render={({ field }) => (
                      <SelectField
                        id="prop-lead"
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        placeholder="Select prospect..."
                        options={(leadsQuery.data?.data ?? []).map((l) => ({
                          value: l.id,
                          label: `${l.businessName} (${l.stage})`,
                        }))}
                      />
                    )}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="prop-plan">Reference Plan</Label>
                  <Controller
                    control={form.control}
                    name="planId"
                    render={({ field }) => (
                      <SelectField
                        id="prop-plan"
                        value={field.value ?? ''}
                        onValueChange={(v) => field.onChange(v || undefined)}
                        options={[
                          { value: '', label: 'Custom' },
                          ...(plansQuery.data?.data ?? []).map((p) => ({
                            value: p.id,
                            label: `${p.name} (${formatMoney(p.monthlyPriceMinor, locale)})`,
                          })),
                        ]}
                      />
                    )}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="prop-fee">Proposed Monthly Fee (Minor Units / Poysha)</Label>
                  <Input
                    id="prop-fee"
                    type="number"
                    min={0}
                    {...form.register('proposedMonthlyFeeMinor', { valueAsNumber: true })}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="prop-valid">Valid Until</Label>
                  <Input id="prop-valid" type="date" {...form.register('validUntil')} />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="prop-scope">Scope Summary</Label>
                  <Textarea id="prop-scope" rows={4} {...form.register('scopeSummary')} />
                </div>

                <SheetFooter className="px-0 pb-2">
                  <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={isCreating}>
                    {isCreating ? 'Creating...' : 'Save Proposal'}
                  </Button>
                </SheetFooter>
              </form>
            </SheetContent>
          </Sheet>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search proposals"
          placeholder="Search lead or scope..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-56 text-xs"
        />
        <SelectField
          aria-label="Filter proposals by status"
          size="sm"
          className="w-44"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter((v || '') as ProposalStatus | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'DRAFT', label: 'DRAFT' },
            { value: 'SENT', label: 'SENT' },
            { value: 'ACCEPTED', label: 'ACCEPTED' },
            { value: 'REJECTED', label: 'REJECTED' },
          ]}
        />
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
        sorting={sorting}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No proposals yet"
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
    </div>
  );
}
