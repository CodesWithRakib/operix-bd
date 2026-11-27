'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Kanban } from 'lucide-react';
import type { LeadDto, LeadStage } from '@operix/contracts';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Input,
  PageHeader,
  SelectField,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetLeadSourcesQuery, useGetLeadsQuery } from '../api/crm.api';
import { CreateLeadSheet } from './CreateLeadSheet';

const STAGES: readonly LeadStage[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'DEMO',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
];

export function LeadsDirectoryView() {
  const router = useRouter();
  const [stage, setStage] = useState<LeadStage | ''>('');
  const [sourceId, setSourceId] = useState('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'updatedAt',
      initialSortOrder: 'desc',
    });

  const sourcesQuery = useGetLeadSourcesQuery();
  const query = useGetLeadsQuery({
    page,
    limit: 20,
    search: debouncedSearch.trim() || undefined,
    stage: stage || undefined,
    sourceId: sourceId || undefined,
    sortBy,
    sortOrder,
  });

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;

  const columns: DataTableColumn<LeadDto>[] = [
    {
      key: 'business',
      header: 'Prospect Business',
      sortable: true,
      sortKey: 'businessName',
      render: (row) => (
        <div>
          <p className="font-medium text-foreground">{row.businessName}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.ownerName} • {row.niche}
          </p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Phone / Social',
      render: (row) => (
        <div className="font-mono text-[11px]">
          <p>{row.phoneNormalized}</p>
          {row.socialHandle ? <p className="text-muted-foreground">{row.socialHandle}</p> : null}
        </div>
      ),
    },
    {
      key: 'stage',
      header: 'Stage',
      sortable: true,
      sortKey: 'stage',
      render: (row) => <StatusBadge status={row.stage} />,
    },
    {
      key: 'volume',
      header: 'Est. Orders/Mo',
      sortable: true,
      sortKey: 'estimatedMonthlyOrders',
      render: (row) => <span className="tabular-nums">{row.estimatedMonthlyOrders ?? '—'}</span>,
    },
    {
      key: 'assignee',
      header: 'Sales Owner',
      render: (row) => (
        <span className="text-muted-foreground">{row.assignedSalesName ?? 'Unassigned'}</span>
      ),
    },
    {
      key: 'updated',
      header: 'Updated',
      sortable: true,
      sortKey: 'updatedAt',
      render: (row) => (
        <span className="text-[11px] text-muted-foreground">{formatDhakaDateTime(row.updatedAt)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Prospect Leads Directory"
        description="Scoped B2B acquisition funnel for Bangladeshi Facebook, Instagram & web sellers."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/app/crm/pipeline">
                <Kanban className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Kanban Board</span>
              </Link>
            </Button>
            <CreateLeadSheet onCreated={(id) => router.push(`/app/crm/leads/${id}`)} />
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="crm-leads-search"
          aria-label="Search leads"
          placeholder="Search business, owner, phone, or handle..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="w-64"
        />
        <SelectField
          id="crm-leads-stage-filter"
          aria-label="Filter by stage"
          value={stage}
          onValueChange={(v) => {
            setStage((v || '') as LeadStage | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Stages' },
            ...STAGES.map((s) => ({ value: s, label: s })),
          ]}
          className="w-44"
        />
        <SelectField
          id="crm-leads-source-filter"
          aria-label="Filter by source"
          value={sourceId}
          onValueChange={(v) => {
            setSourceId(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Sources' },
            ...(sourcesQuery.data?.data ?? []).map((src) => ({
              value: src.id,
              label: src.name,
            })),
          ]}
          className="w-48"
        />
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
        sorting={sorting}
        onRowClick={(r) => router.push(`/app/crm/leads/${r.id}`)}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No prospect leads match current filters"
        emptyDescription="Create your first seller prospect lead to track demos, proposals, and client conversion."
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
