'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Plus } from 'lucide-react';
import {
  CreateContractSchema,
  type ContractDto,
  type CreateContractDto,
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
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import {
  useCreateContractMutation,
  useGetContractsQuery,
  useGetLeadsQuery,
} from '../api/crm.api';

export function ContractsView() {
  const [open, setOpen] = useState(false);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const query = useGetContractsQuery({
    page,
    limit: 20,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const leadsQuery = useGetLeadsQuery({ limit: 50 });
  const [createContract, { isLoading: isCreating }] = useCreateContractMutation();

  const form = useForm<CreateContractDto>({
    resolver: zodResolver(CreateContractSchema) as never,
    defaultValues: {
      leadId: '',
      contractNumber: '',
      signerName: '',
      documentObjectKey: '',
      status: 'SIGNED',
    },
  });

  const handleSubmit = async (values: CreateContractDto) => {
    await createContract({
      body: {
        ...values,
        signerName: values.signerName || undefined,
        documentObjectKey: values.documentObjectKey || undefined,
      },
    }).unwrap();
    setOpen(false);
    form.reset();
  };

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;

  const columns: DataTableColumn<ContractDto>[] = [
    {
      key: 'contractNumber',
      header: 'Contract Number',
      sortable: true,
      sortKey: 'contractNumber',
      render: (row) => <span className="font-mono text-xs font-semibold">{row.contractNumber}</span>,
    },
    {
      key: 'lead',
      header: 'Client Prospect',
      render: (row) => <span className="font-medium">{row.leadBusinessName ?? row.leadId}</span>,
    },
    {
      key: 'signer',
      header: 'Signer',
      sortable: true,
      sortKey: 'signerName',
      render: (row) => <span className="text-muted-foreground">{row.signerName ?? '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'signedAt',
      header: 'Signed At',
      sortable: true,
      sortKey: 'signedAt',
      render: (row) => (
        <span className="text-[11px] text-muted-foreground">
          {row.signedAt ? formatDhakaDateTime(row.signedAt) : '—'}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Commercial Contracts Registry"
        description="Track signed service contracts and document references linked to client leads."
        actions={
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Record Contract</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>Record Commercial Contract</SheetTitle>
                <SheetDescription>Links signed contract metadata to lead and tenant.</SheetDescription>
              </SheetHeader>
              <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-1 flex-col gap-3 px-4 py-2">
                <div className="space-y-1">
                  <Label htmlFor="cont-lead">Lead</Label>
                  <Controller
                    control={form.control}
                    name="leadId"
                    render={({ field }) => (
                      <SelectField
                        id="cont-lead"
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        placeholder="Select lead..."
                        options={(leadsQuery.data?.data ?? []).map((l) => ({
                          value: l.id,
                          label: l.businessName,
                        }))}
                      />
                    )}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="cont-number">Contract Number</Label>
                  <Input id="cont-number" {...form.register('contractNumber')} placeholder="OPX-CON-2026-001" />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="cont-signer">Signer Full Name</Label>
                  <Input id="cont-signer" {...form.register('signerName')} />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="cont-doc">Document Storage Key (Optional)</Label>
                  <Input id="cont-doc" {...form.register('documentObjectKey')} placeholder="contracts/2026/..." />
                </div>

                <SheetFooter className="px-0 pb-2">
                  <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={isCreating}>
                    {isCreating ? 'Saving...' : 'Save Contract'}
                  </Button>
                </SheetFooter>
              </form>
            </SheetContent>
          </Sheet>
        }
      />

      <div className="flex items-center gap-2">
        <Input
          aria-label="Search contracts"
          placeholder="Search contract # or signer..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-56 text-xs"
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
        emptyTitle="No commercial contracts recorded yet"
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
