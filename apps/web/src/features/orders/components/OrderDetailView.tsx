'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import {
  formatBdtMinor,
  type OrderStatus,
  type PermissionKey,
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
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useAddOrderNoteMutation,
  useApproveCancelOrderMutation,
  useGetOrderDetailQuery,
  useRequestCancelOrderMutation,
  useTransitionOrderStatusMutation,
} from '../api/orders.api';

export function OrderDetailView({
  orderId,
  mode,
}: {
  orderId: string;
  mode: 'staff' | 'portal';
}) {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canUpdate = permSet.has('orders.update');
  const canRequestCancel = permSet.has('orders.cancel.request');
  const canApproveCancel = permSet.has('orders.cancel.approve');
  const isStaff = Boolean(me?.user.isPlatformStaff);

  const detailQuery = useGetOrderDetailQuery(
    { tenantId: resolvedTenantId, orderId },
    { skip: !resolvedTenantId || !orderId },
  );

  const [transitionStatus, transitionState] = useTransitionOrderStatusMutation();
  const [requestCancel, cancelReqState] = useRequestCancelOrderMutation();
  const [approveCancel, cancelApproveState] = useApproveCancelOrderMutation();
  const [addNote, noteState] = useAddOrderNoteMutation();

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [approvalDecisionReason, setApprovalDecisionReason] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteVisibleToClient, setNoteVisibleToClient] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const order = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);
  const backHref = mode === 'portal' ? '/portal/orders' : '/app/operations/orders';

  async function handleTransition(toStatus: OrderStatus) {
    if (!resolvedTenantId) return;
    setActionError(null);
    try {
      await transitionStatus({
        tenantId: resolvedTenantId,
        orderId,
        body: { toStatus, reason: `Status updated to ${toStatus}` },
      }).unwrap();
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to update order status.');
    }
  }

  async function handleCancelSubmit(e: FormEvent) {
    e.preventDefault();
    if (!resolvedTenantId) return;
    setActionError(null);
    try {
      await requestCancel({
        tenantId: resolvedTenantId,
        orderId,
        body: { reason: cancelReason.trim() },
      }).unwrap();
      setCancelReason('');
      setCancelOpen(false);
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Cancel request failed.');
    }
  }

  async function handleApprovalDecision(decision: 'APPROVED' | 'REJECTED') {
    if (!resolvedTenantId) return;
    setActionError(null);
    try {
      await approveCancel({
        tenantId: resolvedTenantId,
        orderId,
        body: {
          decision,
          reason: approvalDecisionReason.trim() || `Cancel ${decision.toLowerCase()} via console`,
        },
      }).unwrap();
      setApprovalDecisionReason('');
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Approval decision failed.');
    }
  }

  async function handleAddNote(e: FormEvent) {
    e.preventDefault();
    if (!resolvedTenantId || !noteBody.trim()) return;
    setActionError(null);
    try {
      await addNote({
        tenantId: resolvedTenantId,
        orderId,
        body: {
          body: noteBody.trim(),
          isClientVisible: isStaff ? noteVisibleToClient : true,
        },
      }).unwrap();
      setNoteBody('');
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to save note.');
    }
  }

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr?.message ?? null}
      requestId={parsedErr?.requestId ?? null}
      onRetry={() => void detailQuery.refetch()}
      isEmpty={!detailQuery.isLoading && !order}
      emptyTitle="Order not found"
    >
      {order ? (
        <div className="space-y-4">
          <PageHeader
            title={`${order.orderNumber} · ${order.customerDisplayName}`}
            description={`Created ${new Date(order.createdAt).toLocaleString()} · Payment ${order.paymentMethod}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={backHref}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Orders</span>
                </Link>
                <StatusBadge status={order.status} />
                {canRequestCancel &&
                ['DRAFT', 'PENDING_VERIFICATION', 'CONFIRMED', 'READY_TO_SHIP'].includes(
                  order.status,
                ) &&
                !order.pendingApprovalId ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => setCancelOpen(true)}
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Request Cancel</span>
                  </Button>
                ) : null}
              </div>
            }
          />

          {actionError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {actionError}
            </div>
          ) : null}

          {order.pendingApprovalId ? (
            <Card className="border-amber-300/70 bg-amber-50/60">
              <CardContent className="space-y-2.5 p-4 text-xs">
                <div className="flex items-center gap-2 font-semibold text-amber-950">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>Pending High-Value / Post-Confirm Cancellation Approval</span>
                </div>
                {canApproveCancel ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={approvalDecisionReason}
                      onChange={(e) => setApprovalDecisionReason(e.target.value)}
                      placeholder="Decision note..."
                      className="h-8 flex-1 min-w-48 rounded-md border border-border/60 bg-card px-2.5 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={cancelApproveState.isLoading}
                      onClick={() => void handleApprovalDecision('APPROVED')}
                    >
                      Approve Cancel & Release Stock
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={cancelApproveState.isLoading}
                      onClick={() => void handleApprovalDecision('REJECTED')}
                    >
                      Reject Cancel
                    </Button>
                  </div>
                ) : (
                  <p className="text-amber-900">
                    Waiting for authorized approval (`orders.cancel.approve`).
                  </p>
                )}
              </CardContent>
            </Card>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardContent className="space-y-4 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">
                    Line Item Snapshots ({order.items.length})
                  </h3>
                  <Badge tone="neutral">{order.currency}</Badge>
                </div>

                <div className="overflow-x-auto rounded-lg border border-border/60">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border/60 bg-muted/30 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Product / Variant</th>
                        <th className="px-3 py-2">SKU</th>
                        <th className="px-3 py-2 text-right">Unit Snapshot</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {order.items.map((it) => (
                        <tr key={it.id} className="border-b border-border/40 last:border-0">
                          <td className="px-3 py-2">
                            <p className="font-medium text-foreground">{it.productNameSnapshot}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {it.variantNameSnapshot}
                            </p>
                          </td>
                          <td className="px-3 py-2 font-mono">{it.skuSnapshot}</td>
                          <td className="px-3 py-2 text-right font-mono">
                            {formatBdtMinor(it.unitPriceMinor, 'en')}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold">
                            {formatBdtMinor(it.lineTotalMinor, 'en')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="ml-auto max-w-xs space-y-1.5 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="font-mono">{formatBdtMinor(order.subtotalMinor, 'en')}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Discount</span>
                    <span className="font-mono">- {formatBdtMinor(order.discountMinor, 'en')}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Delivery Fee</span>
                    <span className="font-mono">+ {formatBdtMinor(order.deliveryFeeMinor, 'en')}</span>
                  </div>
                  <div className="flex justify-between border-t border-border/60 pt-1.5 font-semibold text-foreground">
                    <span>Grand Total</span>
                    <span className="font-mono">{formatBdtMinor(order.totalMinor, 'en')}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>COD Collectible</span>
                    <span className="font-mono font-medium">
                      {formatBdtMinor(order.codCollectibleMinor, 'en')}
                    </span>
                  </div>
                </div>

                {canUpdate && order.allowedTransitions.length > 0 ? (
                  <div className="space-y-1.5 border-t border-border/60 pt-3">
                    <p className="text-xs font-semibold text-foreground">Valid State Transitions</p>
                    <div className="flex flex-wrap gap-2">
                      {order.allowedTransitions
                        .filter((st) => st !== 'CANCELLED')
                        .map((nextStatus) => (
                          <Button
                            key={nextStatus}
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={transitionState.isLoading}
                            onClick={() => void handleTransition(nextStatus)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Move to {nextStatus.replace(/_/g, ' ')}</span>
                          </Button>
                        ))}
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardContent className="space-y-2 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">
                    Shipping Address Snapshot
                  </h3>
                  <p className="font-medium text-foreground">
                    {order.shippingAddressSnapshot.recipientName}
                  </p>
                  <p className="font-mono text-muted-foreground">
                    {order.shippingAddressSnapshot.phone ??
                      order.shippingAddressSnapshot.phoneMasked}
                  </p>
                  <p className="text-muted-foreground">
                    {order.shippingAddressSnapshot.area}, {order.shippingAddressSnapshot.district}
                  </p>
                  <p className="text-foreground">
                    {order.shippingAddressSnapshot.addressLine ?? 'Masked (requires PERM-030)'}
                  </p>
                  {order.notes ? (
                    <p className="rounded-md bg-muted/40 p-2 text-[11px] text-muted-foreground">
                      Notes: {order.notes}
                    </p>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-2.5 p-4 text-xs">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Status Timeline</span>
                  </h3>
                  <div className="space-y-2">
                    {order.statusHistory.map((h) => (
                      <div
                        key={h.id}
                        className="border-l-2 border-primary/40 pl-2.5 text-[11px]"
                      >
                        <p className="font-semibold text-foreground">
                          {h.fromStatus ? `${h.fromStatus} -> ` : ''}
                          {h.toStatus}
                        </p>
                        {h.reason ? <p className="text-muted-foreground">{h.reason}</p> : null}
                        <p className="text-muted-foreground">
                          {h.changedByName ?? 'System'} · {new Date(h.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {order.verification ? (
                <Card>
                  <CardContent className="space-y-2.5 p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        COD Verification ({order.verification.attemptCount}/
                        {order.verification.maxAttempts})
                      </h3>
                      <StatusBadge status={order.verification.status} />
                    </div>
                    {order.verification.nextCallbackAt ? (
                      <p className="text-[11px] text-amber-800">
                        Scheduled Callback:{' '}
                        {new Date(order.verification.nextCallbackAt).toLocaleString()}
                      </p>
                    ) : null}
                    {order.verification.attempts.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">
                        No verification calls logged yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {order.verification.attempts.map((att) => (
                          <div
                            key={att.id}
                            className="rounded-md border border-border/50 bg-muted/20 p-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <StatusBadge status={att.outcome} />
                              <span className="text-[10px] text-muted-foreground">
                                {new Date(att.createdAt).toLocaleString()}
                              </span>
                            </div>
                            {att.notes ? <p className="mt-1 text-foreground">{att.notes}</p> : null}
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              {att.actorUserName ?? 'Agent'}
                              {att.durationSeconds !== null ? ` · ${att.durationSeconds}s` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {isStaff ? (
                      <Link
                        href="/app/operations/verification"
                        className="inline-block text-[11px] font-medium text-primary hover:underline"
                      >
                        Open COD Verification Queue →
                      </Link>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardContent className="space-y-2.5 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Shipments & Courier ({order.shipments?.length ?? 0})
                    </h3>
                    <Link
                      href={mode === 'staff' ? '/app/operations/courier' : '/portal/courier'}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Courier Board →
                    </Link>
                  </div>
                  {(order.shipments?.length ?? 0) === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      No courier shipment booked yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {order.shipments?.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/20 p-2"
                        >
                          <div>
                            <Link
                              href={
                                mode === 'staff'
                                  ? `/app/operations/shipments/${s.id}`
                                  : '/portal/courier'
                              }
                              className="font-mono font-semibold text-foreground hover:underline"
                            >
                              {s.trackingNumber ?? s.id.slice(0, 8)}
                            </Link>
                            <p className="text-[10px] text-muted-foreground">{s.providerName}</p>
                          </div>
                          <StatusBadge status={s.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-2.5 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Returns & Refunds ({order.returns?.length ?? 0})
                    </h3>
                    <Link
                      href={mode === 'staff' ? '/app/operations/returns' : '/portal/returns'}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Returns Queue →
                    </Link>
                  </div>
                  {(order.returns?.length ?? 0) === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No return requests opened.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {order.returns?.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/20 p-2"
                        >
                          <div>
                            <Link
                              href={
                                mode === 'staff'
                                  ? `/app/operations/returns/${r.id}`
                                  : `/portal/returns/${r.id}`
                              }
                              className="font-mono font-semibold text-foreground hover:underline"
                            >
                              {r.returnNumber}
                            </Link>
                            <p className="text-[10px] text-muted-foreground">{r.reasonCode}</p>
                          </div>
                          <StatusBadge status={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-2.5 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">
                    Order Notes ({order.orderNotes.length})
                  </h3>
                  <div className="space-y-1.5">
                    {order.orderNotes.map((n) => (
                      <div key={n.id} className="rounded-md border border-border/50 bg-muted/20 p-2">
                        <div className="mb-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
                          <span>{n.authorUserName ?? 'User'}</span>
                          <Badge tone={n.isClientVisible ? 'info' : 'warning'}>
                            {n.isClientVisible ? 'Client Visible' : 'Staff Only'}
                          </Badge>
                        </div>
                        <p className="text-foreground">{n.body}</p>
                      </div>
                    ))}
                  </div>

                  {canUpdate ? (
                    <form onSubmit={handleAddNote} className="space-y-2 pt-1">
                      <Textarea
                        rows={2}
                        required
                        value={noteBody}
                        onChange={(e) => setNoteBody(e.target.value)}
                        placeholder="Add fulfillment or verification note..."
                      />
                      {isStaff ? (
                        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={noteVisibleToClient}
                            onChange={(e) => setNoteVisibleToClient(e.target.checked)}
                          />
                          <span>Visible in Seller Portal</span>
                        </label>
                      ) : null}
                      <Button type="submit" size="sm" variant="outline" disabled={noteState.isLoading}>
                        Add Note
                      </Button>
                    </form>
                  ) : null}
                </CardContent>
              </Card>
            </div>
          </div>

          <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Request Order Cancellation</DialogTitle>
                <DialogDescription>
                  Orders above threshold or already confirmed will trigger a Client Approval gate before releasing reserved inventory.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCancelSubmit} className="space-y-3">
                <FormField label="Cancellation Reason" htmlFor="cancel-reason">
                  <Textarea
                    id="cancel-reason"
                    rows={3}
                    required
                    minLength={3}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Customer changed mind or out of coverage zone"
                  />
                </FormField>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
                    Keep Order
                  </Button>
                  <Button type="submit" variant="destructive" disabled={cancelReqState.isLoading}>
                    {cancelReqState.isLoading ? 'Submitting...' : 'Confirm Cancel Request'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      ) : null}
    </StateBoundary>
  );
}
