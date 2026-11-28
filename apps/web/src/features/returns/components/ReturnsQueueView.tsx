'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { Plus, RotateCcw, Upload } from 'lucide-react';
import {
  formatBdtMinor,
  type PermissionKey,
  type ReturnRequestType,
  type ReturnStatus,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  FormField,
  Input,
  Label,
  PageHeader,
  PaginationBar,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  Textarea,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetOrderDetailQuery, useGetOrdersQuery } from '../../orders/api/orders.api';
import {
  useCreateReturnMutation,
  useGetReturnsQuery,
  usePresignReturnEvidenceMutation,
} from '../api/returns.api';

type ReturnReason =
  | 'DAMAGED_ON_ARRIVAL'
  | 'WRONG_ITEM_SENT'
  | 'SIZE_FIT_MISMATCH'
  | 'QUALITY_ISSUE'
  | 'CUSTOMER_CHANGED_MIND'
  | 'RTO_UNPAID'
  | 'OTHER';

function errMsg(err: unknown): string {
  return parseRtkError(err)?.message ?? 'Unable to complete request.';
}

export function ReturnsQueueView({ mode }: { mode: 'staff' | 'portal' }) {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canCreate = permSet.has('returns.create');

  const [statusFilter, setStatusFilter] = useState<ReturnStatus | ''>('');
  const [typeFilter, setTypeFilter] = useState<ReturnRequestType | ''>('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [requestType, setRequestType] = useState<ReturnRequestType>('RETURN_REFUND');
  const [reasonCode, setReasonCode] = useState<ReturnReason>('DAMAGED_ON_ARRIVAL');
  const [reasonDetails, setReasonDetails] = useState('');
  const [itemQuantities, setItemQuantities] = useState<Record<string, number>>({});
  const [uploadedEvidences, setUploadedEvidences] = useState<
    Array<{ objectKey: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; fileName: string }>
  >([]);
  const [uploading, setUploading] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const returnsQuery = useGetReturnsQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 25,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(typeFilter ? { requestType: typeFilter } : {}),
    },
    { skip: !resolvedTenantId },
  );

  const deliveredOrdersQuery = useGetOrdersQuery(
    { tenantId: resolvedTenantId, status: 'DELIVERED', page: 1, limit: 30 },
    { skip: !resolvedTenantId || !createOpen },
  );
  const failedOrdersQuery = useGetOrdersQuery(
    { tenantId: resolvedTenantId, status: 'FAILED_DELIVERY', page: 1, limit: 20 },
    { skip: !resolvedTenantId || !createOpen },
  );
  const eligibleOrders = [
    ...(deliveredOrdersQuery.data?.data ?? []),
    ...(failedOrdersQuery.data?.data ?? []),
  ];
  const resolvedOrderId = selectedOrderId || eligibleOrders[0]?.id || '';

  const selectedOrderDetail = useGetOrderDetailQuery(
    { tenantId: resolvedTenantId, orderId: resolvedOrderId },
    { skip: !createOpen || !resolvedTenantId || !resolvedOrderId },
  );

  const [presignEvidence] = usePresignReturnEvidenceMutation();
  const [createReturn, createState] = useCreateReturnMutation();

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !resolvedTenantId) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
    const mime = allowed.find((m) => m === file.type);
    if (!mime) {
      setBanner({ tone: 'err', text: 'Only JPEG, PNG, WebP, or PDF evidence files are supported.' });
      return;
    }
    setUploading(true);
    setBanner(null);
    try {
      const presign = await presignEvidence({
        tenantId: resolvedTenantId,
        body: { fileName: file.name, mimeType: mime, sizeBytes: file.size },
      }).unwrap();
      const putRes = await fetch(presign.data.uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': mime },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Evidence upload failed with HTTP ${putRes.status}`);
      }
      setUploadedEvidences((prev) => [
        ...prev,
        { objectKey: presign.data.objectKey, mimeType: mime, fileName: file.name },
      ]);
    } catch (err) {
      setBanner({ tone: 'err', text: err instanceof Error ? err.message : errMsg(err) });
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const items = selectedOrderDetail.data?.data.items ?? [];
    const reqItems = items
      .map((item) => ({
        orderItemId: item.id,
        quantityRequested: itemQuantities[item.id] ?? item.quantity,
      }))
      .filter((x) => x.quantityRequested > 0);

    if (reqItems.length === 0) {
      setBanner({ tone: 'err', text: 'Select at least one return item quantity.' });
      return;
    }
    setBanner(null);
    try {
      const res = await createReturn({
        tenantId: resolvedTenantId,
        body: {
          orderId: resolvedOrderId,
          requestType,
          reasonCode,
          ...(reasonDetails.trim() ? { reasonDetails: reasonDetails.trim() } : {}),
          items: reqItems,
          evidences: uploadedEvidences.map((ev) => ({
            objectKey: ev.objectKey,
            mimeType: ev.mimeType,
          })),
        },
      }).unwrap();
      setCreateOpen(false);
      setReasonDetails('');
      setUploadedEvidences([]);
      setItemQuantities({});
      setBanner({
        tone: 'ok',
        text: `Created return request ${res.data.returnNumber} for order ${res.data.orderNumber}.`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const items = returnsQuery.data?.data ?? [];
  const pagination = returnsQuery.data?.meta?.pagination;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns, Refunds & Exchanges"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(me?.tenants.length ?? 0) > 1 ? (
              <SelectField
                aria-label="Filter returns tenant"
                size="sm"
                value={resolvedTenantId}
                onValueChange={(value) => {
                  dispatch(setActiveTenantId(value));
                  setPage(1);
                }}
                options={(me?.tenants ?? []).map((t) => ({ value: t.id, label: t.name }))}
                className="w-44"
              />
            ) : null}

            <Input
              aria-label="Search returns"
              placeholder="Search return #, order #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-48 text-xs"
            />

            <SelectField
              aria-label="Filter by return status"
              size="sm"
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value as ReturnStatus | '');
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Statuses' },
                { value: 'REQUESTED', label: 'Requested' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'PICKUP_BOOKED', label: 'Pickup Booked' },
                { value: 'INSPECTED', label: 'Inspected' },
                { value: 'REFUNDED', label: 'Refunded' },
                { value: 'EXCHANGED', label: 'Exchanged' },
                { value: 'REJECTED', label: 'Rejected' },
              ]}
              className="w-44"
            />

            <SelectField
              aria-label="Filter by request type"
              size="sm"
              value={typeFilter}
              onValueChange={(value) => {
                setTypeFilter(value as ReturnRequestType | '');
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Types' },
                { value: 'RETURN_REFUND', label: 'Return & Refund' },
                { value: 'EXCHANGE', label: 'Exchange' },
              ]}
              className="w-40"
            />

            <SelectField
              aria-label="Sort returns"
              size="sm"
              value={`${sortBy ?? 'createdAt'}:${sortOrder}`}
              onValueChange={(val) => {
                const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
                sorting.onSortChange(nextField, nextOrder);
              }}
              options={[
                { value: 'createdAt:desc', label: 'Newest First' },
                { value: 'createdAt:asc', label: 'Oldest First' },
                { value: 'returnNumber:asc', label: 'Return # (A-Z)' },
                { value: 'status:asc', label: 'Status (A-Z)' },
              ]}
              className="w-40"
            />

            {canCreate ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                New Return
              </Button>
            ) : null}
          </div>
        }
      />

      {banner ? (
        <div
          className={cn(
            'rounded-xl border-0 px-3.5 py-2.5 text-xs',
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-rose-800',
          )}
        >
          {banner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={returnsQuery.isLoading}
        isForbidden={parseRtkError(returnsQuery.error)?.code === 'PERMISSION_DENIED'}
        errorMessage={
          returnsQuery.isError
            ? (parseRtkError(returnsQuery.error)?.message ?? 'Failed to load returns queue.')
            : null
        }
      >
        <Card>
          <CardContent className="p-0">
            {items.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">
                No return or exchange requests found.
              </div>
            ) : (
              <div className="divide-y divide-border/35">
                {items.map((ret) => {
                  const detailHref =
                    mode === 'staff'
                      ? `/app/operations/returns/${ret.id}`
                      : `/portal/returns/${ret.id}`;
                  return (
                    <div
                      key={ret.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={detailHref}
                            className="font-mono font-semibold text-foreground hover:underline"
                          >
                            {ret.returnNumber}
                          </Link>
                          <StatusBadge status={ret.status} />
                          <Badge tone="neutral">{ret.requestType}</Badge>
                          <code className="text-[11px] text-muted-foreground">{ret.reasonCode}</code>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Order {ret.orderNumber} · {ret.customerName} · {ret.totalRequestedQty} unit(s)
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-[11px] text-muted-foreground">
                          {new Date(ret.createdAt).toLocaleString()}
                        </span>
                        <Button size="sm" variant="outline" asChild>
                          <Link href={detailHref}>
                            <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Review
                          </Link>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
        {pagination && pagination.type === 'offset' ? (
          <div className="mt-3">
            <PaginationBar
              standalone
              page={page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </StateBoundary>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="max-w-lg">
          <SheetHeader>
            <SheetTitle>Create Return / Exchange Request</SheetTitle>
            <SheetDescription>
              Select a delivered or failed-delivery order and attach customer damage/unboxing photo evidence.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreate} className="flex flex-1 flex-col text-xs">
            <SheetBody className="space-y-3">
              <FormField label="Eligible Order" htmlFor="ret-order">
                <SelectField
                  id="ret-order"
                  value={resolvedOrderId}
                  disabled={eligibleOrders.length === 0}
                  placeholder="No DELIVERED / FAILED_DELIVERY orders found"
                  onValueChange={setSelectedOrderId}
                  options={eligibleOrders.map((ord) => ({
                    value: ord.id,
                    label: `${ord.orderNumber} · ${ord.customerDisplayName} (${ord.status}) · ${formatBdtMinor(ord.totalMinor, 'en')}`,
                  }))}
                />
              </FormField>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <FormField label="Request Type" htmlFor="ret-type">
                  <SelectField
                    id="ret-type"
                    value={requestType}
                    onValueChange={(value) => setRequestType(value as ReturnRequestType)}
                    options={[
                      { value: 'RETURN_REFUND', label: 'Return & Refund' },
                      { value: 'EXCHANGE', label: 'Exchange' },
                    ]}
                  />
                </FormField>
                <FormField label="Reason Code" htmlFor="ret-reason">
                  <SelectField
                    id="ret-reason"
                    value={reasonCode}
                    onValueChange={(value) => setReasonCode(value as ReturnReason)}
                    options={[
                      { value: 'DAMAGED_ON_ARRIVAL', label: 'Damaged on Arrival' },
                      { value: 'WRONG_ITEM_SENT', label: 'Wrong Item Sent' },
                      { value: 'SIZE_FIT_MISMATCH', label: 'Size / Fit Mismatch' },
                      { value: 'QUALITY_ISSUE', label: 'Quality Issue' },
                      { value: 'CUSTOMER_CHANGED_MIND', label: 'Customer Changed Mind' },
                      { value: 'RTO_UNPAID', label: 'RTO (Unpaid)' },
                      { value: 'OTHER', label: 'Other' },
                    ]}
                  />
                </FormField>
              </div>

              {selectedOrderDetail.data?.data.items ? (
                <div className="space-y-1.5 rounded-xl border-0 bg-muted/45 p-3">
                  <p className="font-semibold text-foreground">Items & Return Quantities</p>
                  {selectedOrderDetail.data.data.items.map((oi) => (
                    <div key={oi.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {oi.productNameSnapshot} ({oi.skuSnapshot}) · Ordered {oi.quantity}
                      </span>
                      <Input
                        type="number"
                        min={0}
                        max={oi.quantity}
                        value={itemQuantities[oi.id] ?? oi.quantity}
                        onChange={(e) =>
                          setItemQuantities((prev) => ({
                            ...prev,
                            [oi.id]: Number(e.target.value || 0),
                          }))
                        }
                        className="w-20"
                      />
                    </div>
                  ))}
                </div>
              ) : null}

              <FormField label="Notes / Customer Remarks">
                <Textarea
                  rows={2}
                  value={reasonDetails}
                  onChange={(e) => setReasonDetails(e.target.value)}
                  placeholder="Explain issue or exchange preference..."
                />
              </FormField>

              <div className="space-y-1.5">
                <Label
                  htmlFor="return-evidence-upload"
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border/45 bg-muted/25 px-3 py-2.5 text-[11px] font-normal text-muted-foreground hover:bg-muted/45"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{uploading ? 'Uploading evidence...' : 'Attach photo evidence (JPG/PNG/WebP/PDF)'}</span>
                </Label>
                <input
                  id="return-evidence-upload"
                  type="file"
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e)}
                />
                {uploadedEvidences.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {uploadedEvidences.map((ev) => (
                      <Badge key={ev.objectKey} tone="info">
                        {ev.fileName}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading || !resolvedOrderId || uploading}>
                Submit Return Request
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
