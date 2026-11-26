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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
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
      page: 1,
      limit: 50,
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

  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns, Refunds & Exchanges"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(me?.tenants.length ?? 0) > 1 ? (
              <NativeSelect
                aria-label="Filter returns tenant"
                value={resolvedTenantId}
                onChange={(e) => dispatch(setActiveTenantId(e.target.value))}
                className="w-44"
              >
                {me?.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}

            <NativeSelect
              aria-label="Filter by return status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ReturnStatus | '')}
              className="w-44"
            >
              <option value="">All Statuses</option>
              <option value="REQUESTED">Requested</option>
              <option value="APPROVED">Approved</option>
              <option value="PICKUP_BOOKED">Pickup Booked</option>
              <option value="INSPECTED">Inspected</option>
              <option value="REFUNDED">Refunded</option>
              <option value="EXCHANGED">Exchanged</option>
              <option value="REJECTED">Rejected</option>
            </NativeSelect>

            <NativeSelect
              aria-label="Filter by request type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as ReturnRequestType | '')}
              className="w-44"
            >
              <option value="">All Types</option>
              <option value="RETURN_REFUND">Return & Refund</option>
              <option value="EXCHANGE">Exchange</option>
            </NativeSelect>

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
            'rounded-xl border px-3.5 py-2.5 text-xs',
            banner.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-destructive/30 bg-destructive/10 text-destructive',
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
              <div className="divide-y divide-border/50">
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
                        <Link href={detailHref}>
                          <Button size="sm" variant="outline">
                            <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Review
                          </Button>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </StateBoundary>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Return / Exchange Request</DialogTitle>
            <DialogDescription>
              Select a delivered or failed-delivery order and attach customer damage/unboxing photo evidence.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3 text-xs">
            <FormField label="Eligible Order">
              <NativeSelect
                value={resolvedOrderId}
                onChange={(e) => setSelectedOrderId(e.target.value)}
              >
                {eligibleOrders.length === 0 ? (
                  <option value="">No DELIVERED / FAILED_DELIVERY orders found</option>
                ) : (
                  eligibleOrders.map((ord) => (
                    <option key={ord.id} value={ord.id}>
                      {ord.orderNumber} · {ord.customerDisplayName} ({ord.status}) ·{' '}
                      {formatBdtMinor(ord.totalMinor, 'en')}
                    </option>
                  ))
                )}
              </NativeSelect>
            </FormField>

            <div className="grid grid-cols-2 gap-2">
              <FormField label="Request Type">
                <NativeSelect
                  value={requestType}
                  onChange={(e) => setRequestType(e.target.value as ReturnRequestType)}
                >
                  <option value="RETURN_REFUND">Return & Refund</option>
                  <option value="EXCHANGE">Exchange</option>
                </NativeSelect>
              </FormField>
              <FormField label="Reason Code">
                <NativeSelect
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value as ReturnReason)}
                >
                  <option value="DAMAGED_ON_ARRIVAL">Damaged on Arrival</option>
                  <option value="WRONG_ITEM_SENT">Wrong Item Sent</option>
                  <option value="SIZE_FIT_MISMATCH">Size / Fit Mismatch</option>
                  <option value="QUALITY_ISSUE">Quality Issue</option>
                  <option value="CUSTOMER_CHANGED_MIND">Customer Changed Mind</option>
                  <option value="RTO_UNPAID">RTO (Unpaid)</option>
                  <option value="OTHER">Other</option>
                </NativeSelect>
              </FormField>
            </div>

            {selectedOrderDetail.data?.data.items ? (
              <div className="space-y-1.5 rounded-lg border border-border/60 p-2.5">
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
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border/70 px-3 py-2 text-[11px] text-muted-foreground hover:bg-muted/30">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{uploading ? 'Uploading evidence...' : 'Attach photo evidence (JPG/PNG/WebP/PDF)'}</span>
                <input type="file" className="hidden" onChange={(e) => void handleFileUpload(e)} />
              </label>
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

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading || !resolvedOrderId || uploading}>
                Submit Return Request
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
