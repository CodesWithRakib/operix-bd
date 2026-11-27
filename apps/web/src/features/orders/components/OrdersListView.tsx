'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, PlusCircle, Search, Upload } from 'lucide-react';
import { HEADER_TENANT_ID } from '@operix/config';
import {
  formatBdtMinor,
  type OrderStatus,
  type OrderSummaryDto,
  type PaymentMethod,
  type PermissionKey,
} from '@operix/contracts';
import {
  Badge,
  Button,
  DataTable,
  Input,
  PageHeader,
  PermissionGate,
  SelectField,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { CsvImportModal } from '../../catalog/components/CsvImportModal';
import { useGetOrdersQuery, useImportOrdersCsvMutation } from '../api/orders.api';
import { CreateOrderDrawer } from './CreateOrderDrawer';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const ORDER_CSV_TEMPLATE = [
  'customer_phone,recipient_name,district,area,address_line,payment_method,sku,quantity,delivery_fee_bdt,discount_bdt,notes',
  '01712345678,Farhana Akter,Dhaka,Banani,House 24 Road 11,COD,JMD-MRN-STD,1,70,0,Call before delivery',
].join('\n');

export function OrdersListView({
  mode,
  initialCreateOpen = false,
}: {
  mode: 'staff' | 'portal';
  initialCreateOpen?: boolean;
}) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canCreate = permSet.has('orders.create');
  const canExport = permSet.has('orders.export');

  const [statusFilter, setStatusFilter] = useState<OrderStatus | ''>('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentMethod | ''>('');
  const [createOpen, setCreateOpen] = useState(initialCreateOpen);
  const [importOpen, setImportOpen] = useState(false);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const ordersQuery = useGetOrdersQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 20,
      status: statusFilter || undefined,
      paymentMethod: paymentFilter || undefined,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !resolvedTenantId },
  );
  const [importOrdersCsv, importState] = useImportOrdersCsvMutation();

  const items = ordersQuery.data?.data ?? [];
  const pagination = ordersQuery.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const parsedErr = parseRtkError(ordersQuery.error);

  const detailBase = mode === 'portal' ? '/portal/orders' : '/app/operations/orders';

  async function handleExportOrders() {
    if (!resolvedTenantId) return;
    const res = await fetch(`${API_BASE_URL}/orders/export`, {
      credentials: 'include',
      headers: { [HEADER_TENANT_ID]: resolvedTenantId },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'operix-orders.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const columns: DataTableColumn<OrderSummaryDto>[] = [
    {
      key: 'orderNumber',
      header: 'Order #',
      sortable: true,
      sortKey: 'orderNumber',
      render: (o) => (
        <div>
          <p className="font-mono text-xs font-semibold text-foreground">{o.orderNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            {new Date(o.createdAt).toLocaleString()}
          </p>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (o) => (
        <div>
          <p className="text-xs font-medium text-foreground">{o.customerDisplayName}</p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {o.customerPhoneMasked ?? 'Masked'} · {o.itemCount} item(s)
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortKey: 'status',
      render: (o) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={o.status} />
          {o.pendingApprovalId ? <Badge tone="warning">Approval Pending</Badge> : null}
        </div>
      ),
    },
    {
      key: 'payment',
      header: 'Payment',
      render: (o) => (
        <div className="text-xs">
          <Badge tone="neutral">{o.paymentMethod}</Badge>
          {o.paymentMethod === 'COD' ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              COD {formatBdtMinor(o.codCollectibleMinor, 'en')}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total (BDT)',
      sortable: true,
      sortKey: 'totalMinor',
      className: 'text-right',
      render: (o) => (
        <span className="font-mono text-xs font-semibold text-foreground">
          {formatBdtMinor(o.totalMinor, 'en')}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'portal' ? 'Seller Orders' : 'Order Management (BDT Poysha Engine)'}
        description="Immutable SKU price & address snapshots, atomic stock reservation, and COD verification handoff."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'staff' && (me?.tenants.length ?? 0) > 0 ? (
              <SelectField
                aria-label="Filter order tenant"
                size="sm"
                value={resolvedTenantId}
                onValueChange={(value) => {
                  dispatch(setActiveTenantId(value || null));
                  setPage(1);
                }}
                options={(me?.tenants ?? []).map((t) => ({
                  value: t.id,
                  label: t.name,
                }))}
                className="w-48"
              />
            ) : null}

            <PermissionGate allowed={canExport && Boolean(resolvedTenantId)}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleExportOrders()}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
            </PermissionGate>

            <PermissionGate allowed={canCreate && Boolean(resolvedTenantId)}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import CSV</span>
              </Button>
              <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Order</span>
              </Button>
            </PermissionGate>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-56 max-w-sm">
          <Search
            className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search orders"
            placeholder="Order number, customer, or recipient..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-8"
          />
        </div>

        <SelectField
          aria-label="Filter by status"
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value as OrderStatus | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Order Statuses' },
            { value: 'DRAFT', label: 'Draft' },
            { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
            { value: 'CONFIRMED', label: 'Confirmed' },
            { value: 'READY_TO_SHIP', label: 'Ready to Ship' },
            { value: 'COURIER_BOOKED', label: 'Courier Booked' },
            { value: 'IN_TRANSIT', label: 'In Transit' },
            { value: 'DELIVERED', label: 'Delivered' },
            { value: 'ON_HOLD', label: 'On Hold' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
          className="w-52"
        />

        <SelectField
          aria-label="Filter by payment method"
          value={paymentFilter}
          onValueChange={(value) => {
            setPaymentFilter(value as PaymentMethod | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Payment Modes' },
            { value: 'COD', label: 'COD' },
            { value: 'PREPAID_MFS', label: 'Prepaid MFS' },
            { value: 'PREPAID_BANK', label: 'Prepaid Bank' },
            { value: 'PREPAID_CARD', label: 'Prepaid Card' },
          ]}
          className="w-44"
        />
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(o) => o.id}
        sorting={sorting}
        onRowClick={(o) => router.push(`${detailBase}/${o.id}`)}
        isLoading={ordersQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void ordersQuery.refetch()}
        emptyTitle="No orders yet"
        emptyDescription="Create your first order from Inbox or using the New Order drawer."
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

      <CreateOrderDrawer
        open={createOpen}
        onOpenChange={setCreateOpen}
        tenantId={resolvedTenantId}
        onCreated={(orderId) => router.push(`${detailBase}/${orderId}`)}
      />

      <CsvImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        title="Bulk Import Orders CSV"
        description="Validates SKU availability and BD phone numbers; invalid rows produce a downloadable CSV error report."
        sampleTemplate={ORDER_CSV_TEMPLATE}
        isSubmitting={importState.isLoading}
        onSubmitCsv={async ({ csvContent, mode: importMode }) => {
          const res = await importOrdersCsv({
            tenantId: resolvedTenantId,
            body: { csvContent, mode: importMode },
          }).unwrap();
          return {
            importedCount: res.data.createdCount,
            failedCount: res.data.failedCount,
            errorReportUrl: res.data.errorReportUrl,
            errors: res.data.errors,
          };
        }}
      />
    </div>
  );
}
