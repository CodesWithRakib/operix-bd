'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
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
  NativeSelect,
  PageHeader,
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
import { useGetPlansQuery } from '../../subscriptions/api/subscriptions.api';
import {
  useCreateProposalMutation,
  useGetLeadsQuery,
  useGetProposalsQuery,
  useUpdateProposalStatusMutation,
} from '../api/crm.api';

export function ProposalsView() {
  const locale = useLocale() as SupportedLocale;
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<ProposalStatus | ''>('');
  const [open, setOpen] = useState(false);

  const query = useGetProposalsQuery({
    page,
    limit: 20,
    status: statusFilter || undefined,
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
                  <NativeSelect id="prop-lead" {...form.register('leadId')} className="w-full">
                    <option value="">Select prospect...</option>
                    {leadsQuery.data?.data.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.businessName} ({l.stage})
                      </option>
                    ))}
                  </NativeSelect>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="prop-plan">Reference Plan</Label>
                  <NativeSelect id="prop-plan" {...form.register('planId')} className="w-full">
                    <option value="">Custom</option>
                    {plansQuery.data?.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatMoney(p.monthlyPriceMinor, locale)})
                      </option>
                    ))}
                  </NativeSelect>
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

      <div className="flex items-center gap-2">
        <NativeSelect
          aria-label="Filter proposals by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter((e.target.value || '') as ProposalStatus | '');
            setPage(1);
          }}
        >
          <option value="">All Statuses</option>
          <option value="DRAFT">DRAFT</option>
          <option value="SENT">SENT</option>
          <option value="ACCEPTED">ACCEPTED</option>
          <option value="REJECTED">REJECTED</option>
        </NativeSelect>
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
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
