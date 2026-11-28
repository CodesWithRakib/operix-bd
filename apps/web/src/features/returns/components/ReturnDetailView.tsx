'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  PackageOpen,
  RefreshCw,
  ShieldAlert,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  formatBdtMinor,
  parseBdtStringToMinor,
  type PermissionKey,
  type ReceivedCondition,
  type RefundMethod,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FormField,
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
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetProductsQuery } from '../../catalog/api/catalog.api';
import {
  useApproveRefundMutation,
  useApproveReturnMutation,
  useCreateExchangeOrderMutation,
  useExecuteRefundMutation,
  useGetReturnDetailQuery,
  useReceiveReturnMutation,
  useRejectReturnMutation,
  useRequestRefundMutation,
} from '../api/returns.api';

function errMsg(err: unknown): string {
  return parseRtkError(err)?.message ?? 'Unable to complete request.';
}

export function ReturnDetailView({
  returnId,
  mode,
}: {
  returnId: string;
  mode: 'staff' | 'portal';
}) {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const currentUserId = me?.user.id ?? '';
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canApproveReturn = permSet.has('returns.approve');
  const canCreateRefund = permSet.has('returns.create');
  const canApproveRefund = permSet.has('refunds.approve');
  const canExecuteRefund = permSet.has('refunds.execute');

  const detailQuery = useGetReturnDetailQuery(
    { tenantId: resolvedTenantId, returnId },
    { skip: !resolvedTenantId || !returnId },
  );
  const catalogQuery = useGetProductsQuery(
    { tenantId: resolvedTenantId, page: 1, limit: 50 },
    { skip: !resolvedTenantId || mode === 'portal' },
  );

  const [approveReturn, approveRetState] = useApproveReturnMutation();
  const [rejectReturn, rejectRetState] = useRejectReturnMutation();
  const [receiveReturn, receiveState] = useReceiveReturnMutation();
  const [requestRefund, reqRefundState] = useRequestRefundMutation();
  const [approveRefund, appRefundState] = useApproveRefundMutation();
  const [executeRefund, execRefundState] = useExecuteRefundMutation();
  const [createExchange, exchState] = useCreateExchangeOrderMutation();

  const [decisionComments, setDecisionComments] = useState('');
  const [receivedCondition, setReceivedCondition] = useState<ReceivedCondition>('GOOD');
  const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, number>>({});
  const [restockMap, setRestockMap] = useState<Record<string, boolean>>({});
  const [receiveNotes, setReceiveNotes] = useState('');

  const [refundMethod, setRefundMethod] = useState<RefundMethod>('BKASH');
  const [includeDeliveryFee, setIncludeDeliveryFee] = useState(false);
  const [overrideAmountBdt, setOverrideAmountBdt] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [payoutRefMap, setPayoutRefMap] = useState<Record<string, string>>({});

  const [exchangeModalOpen, setExchangeModalOpen] = useState(false);
  const [exchangeVariantId, setExchangeVariantId] = useState('');
  const [exchangeQty, setExchangeQty] = useState(1);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [refundConfirm, setRefundConfirm] = useState<
    | { type: 'approve'; refundId: string; amountMinor: number }
    | { type: 'execute'; refundId: string; amountMinor: number; method: RefundMethod }
    | null
  >(null);

  const detail = detailQuery.data?.data;

  const variants = (catalogQuery.data?.data ?? []).flatMap((p) =>
    p.variants.map((v) => ({ id: v.id, label: `${p.name} — ${v.variantName} (${v.sku})` })),
  );

  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    setBanner(null);
    try {
      if (decision === 'APPROVED') {
        await approveReturn({
          tenantId: resolvedTenantId,
          returnId,
          body: { ...(decisionComments.trim() ? { comments: decisionComments.trim() } : {}) },
        }).unwrap();
      } else {
        await rejectReturn({
          tenantId: resolvedTenantId,
          returnId,
          body: { ...(decisionComments.trim() ? { comments: decisionComments.trim() } : {}) },
        }).unwrap();
      }
      setDecisionComments('');
      setBanner({ tone: 'ok', text: `Return request ${decision.toLowerCase()} cleanly.` });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleReceive = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBanner(null);
    try {
      await receiveReturn({
        tenantId: resolvedTenantId,
        returnId,
        body: {
          receivedCondition,
          items: detail.items.map((item) => ({
            returnItemId: item.id,
            quantityReceived: receiveQtyMap[item.id] ?? item.quantityRequested,
            restockApproved: restockMap[item.id] ?? receivedCondition === 'GOOD',
          })),
          ...(receiveNotes.trim() ? { notes: receiveNotes.trim() } : {}),
        },
      }).unwrap();
      setReceiveNotes('');
      setBanner({
        tone: 'ok',
        text: 'Return inspection recorded and approved items restocked cleanly.',
      });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleRequestRefund = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const overrideMinor = overrideAmountBdt.trim()
        ? parseBdtStringToMinor(overrideAmountBdt)
        : undefined;
      await requestRefund({
        tenantId: resolvedTenantId,
        returnId,
        body: {
          method: refundMethod,
          includeDeliveryFee,
          ...(overrideMinor !== undefined ? { overrideAmountMinor: overrideMinor } : {}),
          ...(overrideReason.trim() ? { overrideReason: overrideReason.trim() } : {}),
        },
      }).unwrap();
      setOverrideAmountBdt('');
      setOverrideReason('');
      setBanner({
        tone: 'ok',
        text: 'Refund request submitted for distinct maker-checker approval.',
      });
    } catch (err) {
      setBanner({ tone: 'err', text: err instanceof Error ? err.message : errMsg(err) });
    }
  };

  const handleCreateExchange = async (e: FormEvent) => {
    e.preventDefault();
    const chosenVariant = exchangeVariantId || variants[0]?.id || '';
    if (!chosenVariant) return;
    setBanner(null);
    try {
      const res = await createExchange({
        tenantId: resolvedTenantId,
        returnId,
        body: {
          replacementItems: [{ productVariantId: chosenVariant, quantity: exchangeQty }],
          deliveryFeeMinor: 0,
        },
      }).unwrap();
      setExchangeModalOpen(false);
      setBanner({
        tone: 'ok',
        text: `Created replacement order ${res.data.exchangeOrder.replacementOrderNumber} cleanly.`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parseRtkError(detailQuery.error)?.code === 'PERMISSION_DENIED'}
      errorMessage={
        detailQuery.isError
          ? (parseRtkError(detailQuery.error)?.message ?? 'Failed to load return details.')
          : null
      }
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title={`${detail.returnNumber} · ${detail.customerName}`}
            description={`Order ${detail.orderNumber} (${detail.paymentMethod}) · Reason ${detail.reasonCode}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <Link href={mode === 'staff' ? '/app/operations/returns' : '/portal/returns'}>
                    <ArrowLeft className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Returns Queue
                  </Link>
                </Button>
                <StatusBadge status={detail.status} />
                <Badge tone="neutral">{detail.requestType}</Badge>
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

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <Card>
                <CardContent className="space-y-3 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">
                    Returned Items ({detail.items.length})
                  </h3>
                  <div className="overflow-hidden rounded-xl border border-border/35">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Product</TableHead>
                          <TableHead>SKU</TableHead>
                          <TableHead>Req / Ord</TableHead>
                          <TableHead>Received</TableHead>
                          <TableHead>Value</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="font-medium text-foreground">
                              {item.productNameSnapshot}{' '}
                              <span className="font-normal text-muted-foreground">
                                ({item.variantNameSnapshot})
                              </span>
                            </TableCell>
                            <TableCell className="font-mono text-[11px]">{item.skuSnapshot}</TableCell>
                            <TableCell>
                              {item.quantityRequested} / {item.orderedQuantity}
                            </TableCell>
                            <TableCell>
                              {item.quantityReceived !== null
                                ? `${item.quantityReceived} (${item.restockApproved ? 'Restocked' : 'Damaged/Hold'})`
                                : 'Pending'}
                            </TableCell>
                            <TableCell className="font-mono">
                              {formatBdtMinor(item.lineTotalMinor, 'en')}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {detail.reasonDetails ? (
                    <p className="rounded-xl bg-muted/45 p-2.5 text-muted-foreground">
                      {detail.reasonDetails}
                    </p>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-3 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">
                    Evidence Gallery (Signed 15-min R2/Storage URLs · {detail.evidences.length})
                  </h3>
                  {detail.evidences.length === 0 ? (
                    <p className="text-muted-foreground">No photo evidence attached.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {detail.evidences.map((ev) => (
                        <div
                          key={ev.id}
                          className="overflow-hidden rounded-xl border-0 bg-muted/45 p-2"
                        >
                          {ev.mimeType.startsWith('image/') ? (
                            <button
                              type="button"
                              onClick={() => setPreviewUrl(ev.signedUrl)}
                              className="block w-full cursor-pointer overflow-hidden rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
                            >
                              {/* Signed short-lived internal API image URL */}
                              <img
                                src={ev.signedUrl}
                                alt="Customer return evidence"
                                className="h-28 w-full rounded object-cover"
                              />
                            </button>
                          ) : (
                            <a
                              href={ev.signedUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-block font-medium text-primary hover:underline"
                            >
                              Open PDF Evidence
                            </a>
                          )}
                          <p className="mt-1.5 truncate text-[10px] text-muted-foreground">
                            {ev.mimeType} · {ev.uploadedByName ?? 'User'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {mode === 'staff' &&
              canApproveReturn &&
              (detail.status === 'APPROVED' || detail.status === 'PICKUP_BOOKED') ? (
                <Card>
                  <CardContent className="space-y-3 p-4 text-xs">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <PackageOpen className="h-4 w-4 text-primary" aria-hidden="true" />
                      <span>Receive & Atomic Restock Inspection</span>
                    </h3>
                    <form onSubmit={handleReceive} className="space-y-3">
                      <FormField label="Received Condition" htmlFor="ret-condition">
                        <SelectField
                          id="ret-condition"
                          value={receivedCondition}
                          onValueChange={(value) => setReceivedCondition(value as ReceivedCondition)}
                          options={[
                            { value: 'GOOD', label: 'GOOD (Resalable condition)' },
                            { value: 'DAMAGED', label: 'DAMAGED (Quarantine / Write-off)' },
                            { value: 'WRONG_ITEM', label: 'WRONG ITEM' },
                          ]}
                        />
                      </FormField>
                      <div className="space-y-2">
                        {detail.items.map((item) => {
                          const qty = receiveQtyMap[item.id] ?? item.quantityRequested;
                          const restock = restockMap[item.id] ?? receivedCondition === 'GOOD';
                          return (
                            <div
                              key={item.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-0 bg-muted/45 p-2.5"
                            >
                              <span className="font-medium">
                                {item.productNameSnapshot} ({item.skuSnapshot})
                              </span>
                              <div className="flex items-center gap-3">
                                <Input
                                  type="number"
                                  min={0}
                                  max={item.quantityRequested}
                                  value={qty}
                                  onChange={(e) =>
                                    setReceiveQtyMap((p) => ({
                                      ...p,
                                      [item.id]: Number(e.target.value || 0),
                                    }))
                                  }
                                  className="w-20"
                                />
                                <Label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-normal">
                                  <Checkbox
                                    checked={restock}
                                    onCheckedChange={(checked) =>
                                      setRestockMap((p) => ({ ...p, [item.id]: checked === true }))
                                    }
                                  />
                                  <span>Restock SKU</span>
                                </Label>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <FormField label="Inspection Notes">
                        <Input
                          value={receiveNotes}
                          onChange={(e) => setReceiveNotes(e.target.value)}
                          placeholder="Tags intact; returned to Banani bin A-2"
                        />
                      </FormField>
                      <Button type="submit" size="sm" disabled={receiveState.isLoading}>
                        Confirm Receipt & Restock
                      </Button>
                    </form>
                  </CardContent>
                </Card>
              ) : null}
            </div>

            <div className="space-y-4">
              {canApproveReturn && detail.status === 'REQUESTED' ? (
                <Card>
                  <CardContent className="space-y-2.5 p-4 text-xs">
                    <h3 className="text-sm font-semibold text-foreground">Return Approval Decision</h3>
                    <Textarea
                      rows={2}
                      value={decisionComments}
                      onChange={(e) => setDecisionComments(e.target.value)}
                      placeholder="Approval or rejection remarks..."
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={approveRetState.isLoading || rejectRetState.isLoading}
                        onClick={() => void handleDecision('APPROVED')}
                      >
                        <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Approve Return
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={approveRetState.isLoading || rejectRetState.isLoading}
                        onClick={() => void handleDecision('REJECTED')}
                      >
                        <XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Wallet className="h-4 w-4 text-primary" aria-hidden="true" />
                      <span>Refund & Maker-Checker</span>
                    </h3>
                    <span className="font-mono font-semibold text-foreground">
                      Max {formatBdtMinor(detail.eligibleRefundMinor, 'en')}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Server-calculated ceiling: {formatBdtMinor(detail.eligibleRefundMinor, 'en')} (unpaid COD RTO automatically yields ৳ 0.00).
                  </p>

                  {detail.refunds.length === 0 &&
                  canCreateRefund &&
                  (detail.status === 'APPROVED' || detail.status === 'INSPECTED') ? (
                    <form onSubmit={handleRequestRefund} className="space-y-2 border-t border-border/35 pt-2.5">
                      <FormField label="Refund Payout Method" htmlFor="refund-method">
                        <SelectField
                          id="refund-method"
                          value={refundMethod}
                          onValueChange={(value) => setRefundMethod(value as RefundMethod)}
                          options={[
                            { value: 'BKASH', label: 'bKash' },
                            { value: 'NAGAD', label: 'Nagad' },
                            { value: 'BANK', label: 'Bank Transfer' },
                            { value: 'STORE_CREDIT', label: 'Store Credit' },
                          ]}
                        />
                      </FormField>
                      <Label className="flex cursor-pointer items-center gap-2 text-[11px] font-normal">
                        <Checkbox
                          checked={includeDeliveryFee}
                          onCheckedChange={(checked) => setIncludeDeliveryFee(checked === true)}
                        />
                        <span>Include delivery fee refund</span>
                      </Label>
                      {canApproveRefund ? (
                        <div className="space-y-1.5 rounded-xl bg-muted/45 p-2.5">
                          <FormField label="Optional Override Amount (BDT)">
                            <Input
                              value={overrideAmountBdt}
                              onChange={(e) => setOverrideAmountBdt(e.target.value)}
                              placeholder="Leave blank to use eligible amount"
                            />
                          </FormField>
                          {overrideAmountBdt.trim() ? (
                            <FormField label="Override Justification (10+ chars)">
                              <Input
                                required
                                minLength={10}
                                value={overrideReason}
                                onChange={(e) => setOverrideReason(e.target.value)}
                              />
                            </FormField>
                          ) : null}
                        </div>
                      ) : null}
                      <Button type="submit" size="sm" disabled={reqRefundState.isLoading}>
                        Request Refund
                      </Button>
                    </form>
                  ) : null}

                  {detail.refunds.map((rf) => {
                    const isSameRequester = rf.requestedBy === currentUserId;
                    return (
                      <div
                        key={rf.id}
                        className="space-y-2 rounded-xl border-0 bg-muted/45 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={rf.status} />
                          <span className="font-mono font-semibold text-foreground">
                            {formatBdtMinor(rf.approvedAmountMinor, 'en')} via {rf.method}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Requested by: {rf.requestedByName ?? 'User'}
                          {rf.approvedByName ? ` · Approved by: ${rf.approvedByName}` : ''}
                          {rf.executedByName ? ` · Executed by: ${rf.executedByName}` : ''}
                        </p>
                        {rf.providerReference ? (
                          <p className="font-mono text-[11px] text-emerald-700">
                            Ref: {rf.providerReference}
                          </p>
                        ) : null}
                        {isSameRequester && rf.status !== 'COMPLETED' ? (
                          <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              Maker-Checker active: another authorized approver/executor must process this refund.
                            </span>
                          </div>
                        ) : null}

                        {rf.status === 'PENDING_APPROVAL' && canApproveRefund ? (
                          <Button
                            size="sm"
                            disabled={isSameRequester || appRefundState.isLoading}
                            onClick={() =>
                              setRefundConfirm({
                                type: 'approve',
                                refundId: rf.id,
                                amountMinor: rf.approvedAmountMinor,
                              })
                            }
                          >
                            Approve Refund
                          </Button>
                        ) : null}

                        {rf.status === 'APPROVED' && canExecuteRefund ? (
                          <div className="space-y-1.5 pt-1">
                            {rf.method !== 'STORE_CREDIT' ? (
                              <Input
                                value={payoutRefMap[rf.id] ?? ''}
                                onChange={(e) =>
                                  setPayoutRefMap((p) => ({ ...p, [rf.id]: e.target.value }))
                                }
                                placeholder="bKash/Nagad TxID or bank ref"
                              />
                            ) : null}
                            <Button
                              size="sm"
                              disabled={isSameRequester || execRefundState.isLoading}
                              onClick={() =>
                                setRefundConfirm({
                                  type: 'execute',
                                  refundId: rf.id,
                                  amountMinor: rf.approvedAmountMinor,
                                  method: rf.method,
                                })
                              }
                            >
                              Execute Refund Payout
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-2.5 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">Exchange Orders</h3>
                  {detail.exchangeOrders.map((ex) => (
                    <div
                      key={ex.id}
                      className="flex items-center justify-between rounded-xl border-0 bg-muted/45 p-2.5"
                    >
                      <Link
                        href={
                          mode === 'staff'
                            ? `/app/operations/orders/${ex.replacementOrderId}`
                            : `/portal/orders/${ex.replacementOrderId}`
                        }
                        className="font-mono font-semibold text-primary hover:underline"
                      >
                        {ex.replacementOrderNumber}
                      </Link>
                      <StatusBadge status={ex.replacementOrderStatus} />
                    </div>
                  ))}
                  {mode === 'staff' &&
                  canApproveReturn &&
                  detail.exchangeOrders.length === 0 &&
                  (detail.status === 'APPROVED' || detail.status === 'INSPECTED') ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setExchangeModalOpen(true)}
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Create Exchange Order
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            </div>
          </div>

          <Dialog open={Boolean(previewUrl)} onOpenChange={() => setPreviewUrl(null)}>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Return Evidence Photo</DialogTitle>
              </DialogHeader>
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Full return evidence"
                  className="max-h-[70vh] w-full rounded object-contain"
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Sheet open={exchangeModalOpen} onOpenChange={setExchangeModalOpen}>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>Create Replacement Exchange Order</SheetTitle>
                <SheetDescription>
                  Reserves replacement SKU inventory atomically and links back to {detail.returnNumber}.
                </SheetDescription>
              </SheetHeader>
              <form onSubmit={handleCreateExchange} className="flex flex-1 flex-col text-xs">
                <SheetBody className="space-y-3">
                  <FormField label="Replacement Variant" htmlFor="exchange-variant">
                    <SelectField
                      id="exchange-variant"
                      value={exchangeVariantId || variants[0]?.id || ''}
                      placeholder="Select replacement variant..."
                      onValueChange={setExchangeVariantId}
                      options={variants.map((v) => ({ value: v.id, label: v.label }))}
                    />
                  </FormField>
                  <FormField label="Quantity">
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={exchangeQty}
                      onChange={(e) => setExchangeQty(Number(e.target.value || 1))}
                    />
                  </FormField>
                </SheetBody>
                <SheetFooter>
                  <Button type="button" variant="outline" onClick={() => setExchangeModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={exchState.isLoading || variants.length === 0}>
                    Create Exchange Order
                  </Button>
                </SheetFooter>
              </form>
            </SheetContent>
          </Sheet>

          <ConfirmDialog
            open={Boolean(refundConfirm)}
            onOpenChange={(o) => !o && setRefundConfirm(null)}
            title={
              refundConfirm?.type === 'approve'
                ? `Approve refund of ${formatBdtMinor(refundConfirm.amountMinor, 'en')}?`
                : `Execute payout of ${formatBdtMinor(refundConfirm?.amountMinor ?? 0, 'en')}?`
            }
            description={
              refundConfirm?.type === 'approve'
                ? 'Approves the refund request under maker-checker controls for financial payout execution.'
                : `Disburses funds via ${refundConfirm?.method ?? 'selected method'} and marks refund completed.`
            }
            confirmLabel={
              refundConfirm?.type === 'approve' ? 'Approve Refund' : 'Execute Refund Payout'
            }
            variant={refundConfirm?.type === 'execute' ? 'destructive' : 'default'}
            isSubmitting={appRefundState.isLoading || execRefundState.isLoading}
            onConfirm={async () => {
              if (!refundConfirm) return;
              setBanner(null);
              try {
                if (refundConfirm.type === 'approve') {
                  await approveRefund({
                    tenantId: resolvedTenantId,
                    refundId: refundConfirm.refundId,
                    body: { notes: 'Approved refund payout' },
                  }).unwrap();
                  setBanner({ tone: 'ok', text: 'Refund approved cleanly.' });
                } else {
                  const ref = payoutRefMap[refundConfirm.refundId]?.trim();
                  await executeRefund({
                    tenantId: resolvedTenantId,
                    refundId: refundConfirm.refundId,
                    body: { ...(ref ? { providerReference: ref } : {}) },
                  }).unwrap();
                  setBanner({ tone: 'ok', text: 'Refund payout executed.' });
                }
              } catch (err) {
                setBanner({ tone: 'err', text: errMsg(err) });
              } finally {
                setRefundConfirm(null);
              }
            }}
          />
        </div>
      ) : null}
    </StateBoundary>
  );
}
