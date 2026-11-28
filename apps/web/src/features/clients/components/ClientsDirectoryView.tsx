'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Plus } from 'lucide-react';
import {
  CreateDirectClientSchema,
  type ClientSummaryDto,
  type CreateDirectClientDto,
  type TenantStatus,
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
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetPlansQuery } from '../../subscriptions/api/subscriptions.api';
import { useCreateDirectClientMutation, useGetClientsQuery } from '../api/clients.api';

export function ClientsDirectoryView() {
  const router = useRouter();
  const meQuery = useGetMeQuery();
  const [status, setStatus] = useState<TenantStatus | ''>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const query = useGetClientsQuery({
    page,
    limit: 20,
    search: debouncedSearch.trim() || undefined,
    status: status || undefined,
    sortBy,
    sortOrder,
  });
  const plansQuery = useGetPlansQuery({ activeOnly: true });
  const [createDirectClient, { isLoading: isCreating }] = useCreateDirectClientMutation();

  const permSet = new Set(meQuery.data?.data.permissions.map((p) => p.key) ?? []);

  const form = useForm<CreateDirectClientDto>({
    resolver: zodResolver(CreateDirectClientSchema) as never,
    defaultValues: {
      name: '',
      slug: '',
      ownerEmail: '',
      ownerFullName: '',
      planId: '',
      niche: '',
      timezone: 'Asia/Dhaka',
      locale: 'bn',
    },
  });

  const handleCreate = async (values: CreateDirectClientDto) => {
    setSubmitErr(null);
    try {
      const res = await createDirectClient({ body: values }).unwrap();
      setModalOpen(false);
      form.reset();
      router.push(`/app/clients/${res.data.tenantId}/onboarding`);
    } catch (err) {
      setSubmitErr(parseRtkError(err)?.message ?? 'Unable to create client organization.');
    }
  };

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;

  const columns: DataTableColumn<ClientSummaryDto>[] = [
    {
      key: 'name',
      header: 'Client Organization',
      sortable: true,
      sortKey: 'name',
      render: (row) => (
        <div>
          <p className="font-medium text-foreground">{row.name}</p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {row.slug} • {row.niche ?? 'General'}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Tenant Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'onboarding',
      header: 'Onboarding',
      render: (row) =>
        row.onboardingStatus ? <StatusBadge status={row.onboardingStatus} /> : <span>—</span>,
    },
    {
      key: 'plan',
      header: 'Subscription',
      render: (row) => (
        <div className="flex items-center gap-2">
          <span className="font-medium">{row.planName ?? 'None'}</span>
          {row.subscriptionStatus ? <StatusBadge status={row.subscriptionStatus} /> : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Client Organizations"
        description="Manage seller tenant lifecycles, onboarding gates, and dedicated staff assignments."
        actions={
          permSet.has('clients.create') ? (
            <Sheet open={modalOpen} onOpenChange={setModalOpen}>
              <SheetTrigger asChild>
                <Button size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Provision Client</span>
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="max-w-lg">
                <SheetHeader>
                  <SheetTitle>Direct Client Provisioning</SheetTitle>
                  <SheetDescription>
                    Creates isolated tenant, starter checklist, subscription, and Client Owner invite.
                  </SheetDescription>
                </SheetHeader>
                <form onSubmit={form.handleSubmit(handleCreate)} className="flex flex-1 flex-col">
                  <SheetBody className="space-y-3">
                    {submitErr ? (
                      <div className="rounded-xl border-0 bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
                        {submitErr}
                      </div>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="dir-name">Organization Name</Label>
                        <Input id="dir-name" {...form.register('name')} placeholder="Sylhet Craft Store" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="dir-slug">Slug</Label>
                        <Input id="dir-slug" {...form.register('slug')} placeholder="sylhet-craft-store" />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="dir-owner-name">Owner Name</Label>
                        <Input id="dir-owner-name" {...form.register('ownerFullName')} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="dir-owner-email">Owner Email</Label>
                        <Input id="dir-owner-email" type="email" {...form.register('ownerEmail')} />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="dir-niche">Niche</Label>
                        <Input id="dir-niche" {...form.register('niche')} placeholder="Apparel, Cosmetics..." />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="dir-plan">Plan</Label>
                        <Controller
                          control={form.control}
                          name="planId"
                          render={({ field }) => (
                            <SelectField
                              id="dir-plan"
                              value={field.value ?? ''}
                              onValueChange={field.onChange}
                              placeholder="Select plan..."
                              options={(plansQuery.data?.data ?? []).map((p) => ({
                                value: p.id,
                                label: p.name,
                              }))}
                            />
                          )}
                        />
                      </div>
                    </div>
                  </SheetBody>
                  <SheetFooter>
                    <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isCreating}>
                      {isCreating ? 'Creating...' : 'Create Client'}
                    </Button>
                  </SheetFooter>
                </form>
              </SheetContent>
            </Sheet>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search clients"
          placeholder="Search name or slug..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="w-60"
        />
        <SelectField
          aria-label="Filter clients by status"
          value={status}
          onValueChange={(v) => {
            setStatus((v || '') as TenantStatus | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'PENDING_SETUP', label: 'PENDING SETUP' },
            { value: 'ACTIVE', label: 'ACTIVE' },
            { value: 'GRACE', label: 'GRACE' },
            { value: 'SUSPENDED', label: 'SUSPENDED' },
            { value: 'OFFBOARDED', label: 'OFFBOARDED' },
          ]}
          className="w-44"
        />
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
        sorting={sorting}
        onRowClick={(r) => router.push(`/app/clients/${r.id}`)}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No client organizations visible in your scope"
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
