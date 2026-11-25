'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  NativeSelect,
  PageHeader,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetPlansQuery } from '../../subscriptions/api/subscriptions.api';
import { useCreateDirectClientMutation, useGetClientsQuery } from '../api/clients.api';

export function ClientsDirectoryView() {
  const router = useRouter();
  const meQuery = useGetMeQuery();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<TenantStatus | ''>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  const query = useGetClientsQuery({
    page,
    limit: 20,
    search: search.trim() || undefined,
    status: status || undefined,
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
      key: 'client',
      header: 'Client Organization',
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
            <Dialog open={modalOpen} onOpenChange={setModalOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Provision Client</span>
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Direct Client Provisioning</DialogTitle>
                  <DialogDescription>
                    Creates isolated tenant, starter checklist, subscription, and Client Owner invite.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={form.handleSubmit(handleCreate)} className="space-y-3">
                  {submitErr ? (
                    <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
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
                      <NativeSelect id="dir-plan" {...form.register('planId')} className="w-full">
                        <option value="">Select plan...</option>
                        {plansQuery.data?.data.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" size="sm" onClick={() => setModalOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isCreating}>
                      {isCreating ? 'Creating...' : 'Create Client'}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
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
        <NativeSelect
          aria-label="Filter clients by status"
          value={status}
          onChange={(e) => {
            setStatus((e.target.value || '') as TenantStatus | '');
            setPage(1);
          }}
        >
          <option value="">All Statuses</option>
          <option value="PENDING_SETUP">PENDING SETUP</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="GRACE">GRACE</option>
          <option value="SUSPENDED">SUSPENDED</option>
          <option value="OFFBOARDED">OFFBOARDED</option>
        </NativeSelect>
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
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
