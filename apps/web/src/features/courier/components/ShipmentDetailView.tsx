'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, RefreshCw, Truck, XCircle } from 'lucide-react';
import { formatBdtMinor, type PermissionKey, type ShipmentStatus } from '@operix/contracts';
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
  PageHeader,
  SelectField,
  StateBoundary,
  StatusBadge,
  Textarea,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useCancelShipmentMutation,
  useGetShipmentTrackingQuery,
  useLazyGetShipmentTrackingQuery,
  useReconcileShipmentMutation,
  useRecordShipmentManualEventMutation,
} from '../api/courier.api';

function errMsg(err: unknown): string {
  return parseRtkError(err)?.message ?? 'Unable to complete request.';
}

export function ShipmentDetailView({
  shipmentId,
  mode,
}: {
  shipmentId: string;
  mode: 'staff' | 'portal';
}) {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canBook = permSet.has('courier.shipments.book');
  const canCancel = permSet.has('courier.shipments.cancel');

  const trackingQuery = useGetShipmentTrackingQuery(
    { tenantId: resolvedTenantId, shipmentId },
    { skip: !resolvedTenantId || !shipmentId },
  );
  const [triggerRefresh, refreshState] = useLazyGetShipmentTrackingQuery();
  const [reconcileShipment, reconcileState] = useReconcileShipmentMutation();
  const [recordManualEvent, manualEventState] = useRecordShipmentManualEventMutation();
  const [cancelShipment, cancelState] = useCancelShipmentMutation();

  const [manualStatus, setManualStatus] = useState<ShipmentStatus>('IN_TRANSIT');
  const [manualDesc, setManualDesc] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const tracking = trackingQuery.data?.data;
  const shipment = tracking?.shipment;
  const events = tracking?.events ?? [];

  const handleManualUpdate = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      await recordManualEvent({
        tenantId: resolvedTenantId,
        shipmentId,
        body: {
          status: manualStatus,
          ...(manualDesc.trim() ? { description: manualDesc.trim() } : {}),
        },
      }).unwrap();
      setManualDesc('');
      setBanner({ tone: 'ok', text: `Updated shipment tracking state to ${manualStatus}.` });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleCancel = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      await cancelShipment({
        tenantId: resolvedTenantId,
        shipmentId,
        body: { reason: cancelReason.trim() },
      }).unwrap();
      setCancelOpen(false);
      setCancelReason('');
      setBanner({ tone: 'ok', text: 'Shipment cancellation check processed cleanly.' });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  return (
    <StateBoundary
      isLoading={trackingQuery.isLoading}
      isForbidden={parseRtkError(trackingQuery.error)?.code === 'PERMISSION_DENIED'}
      errorMessage={
        trackingQuery.isError
          ? (parseRtkError(trackingQuery.error)?.message ?? 'Failed to load shipment tracking.')
          : null
      }
    >
      {shipment ? (
        <div className="space-y-4">
          <PageHeader
            title={`Shipment ${shipment.trackingNumber ?? shipment.id.slice(0, 8)}`}
            description={`Order ${shipment.orderNumber} · ${shipment.providerName}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <Link href={mode === 'staff' ? '/app/operations/courier' : '/portal/courier'}>
                    <ArrowLeft className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Courier Board
                  </Link>
                </Button>
                <StatusBadge status={shipment.status} />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={refreshState.isFetching}
                  onClick={() =>
                    void triggerRefresh({
                      tenantId: resolvedTenantId,
                      shipmentId,
                      refresh: true,
                    })
                  }
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Sync Tracking
                </Button>
                {canCancel &&
                shipment.status !== 'CANCELLED' &&
                shipment.status !== 'DELIVERED' &&
                shipment.status !== 'RETURNED' ? (
                  <Button size="sm" variant="destructive" onClick={() => setCancelOpen(true)}>
                    <XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Cancel Shipment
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

          {shipment.status === 'UNKNOWN' || shipment.reconciliationRequired ? (
            <Card className="border-0 bg-violet-50/80">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                <div className="flex items-center gap-2 text-violet-950">
                  <AlertTriangle className="h-4 w-4 text-violet-700" aria-hidden="true" />
                  <span>
                    Booking timed out or returned ambiguous response. Check provider by invoice{' '}
                    <strong className="font-mono">{shipment.orderNumber}</strong> before retrying.
                  </span>
                </div>
                {canBook ? (
                  <Button
                    size="sm"
                    disabled={reconcileState.isLoading}
                    onClick={async () => {
                      try {
                        await reconcileShipment({ tenantId: resolvedTenantId, shipmentId }).unwrap();
                        setBanner({ tone: 'ok', text: 'Reconciliation completed cleanly.' });
                      } catch (err) {
                        setBanner({ tone: 'err', text: errMsg(err) });
                      }
                    }}
                  >
                    Reconcile Now
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardContent className="space-y-3 p-4 text-xs">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Truck className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Immutable Tracking Events ({events.length})</span>
                </h3>
                {events.length === 0 ? (
                  <p className="text-muted-foreground">No tracking events logged yet.</p>
                ) : (
                  <div className="space-y-2">
                    {events.map((evt) => (
                      <div
                        key={evt.id}
                        className="rounded-xl border-0 bg-muted/45 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <StatusBadge status={evt.normalizedStatus} />
                            <Badge tone="neutral">{evt.source}</Badge>
                            <code className="text-[11px] text-muted-foreground">{evt.rawStatus}</code>
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {new Date(evt.occurredAt).toLocaleString()}
                          </span>
                        </div>
                        {evt.description ? <p className="mt-1 text-foreground">{evt.description}</p> : null}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardContent className="space-y-2 p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">Consignment Details</h3>
                  <div className="space-y-1 text-muted-foreground">
                    <p>
                      Order:{' '}
                      <Link
                        href={`/app/operations/orders/${shipment.orderId}`}
                        className="font-mono font-medium text-foreground hover:underline"
                      >
                        {shipment.orderNumber}
                      </Link>
                    </p>
                    <p>
                      Recipient: <strong className="text-foreground">{shipment.customerName}</strong>
                    </p>
                    <p>
                      Area: {shipment.recipientArea}, {shipment.recipientDistrict}
                    </p>
                    <p>
                      COD Amount:{' '}
                      <span className="font-mono font-medium text-foreground">
                        {formatBdtMinor(shipment.codAmountMinor, 'en')}
                      </span>
                    </p>
                    <p>
                      External ID:{' '}
                      <span className="font-mono">{shipment.externalShipmentId ?? 'Pending'}</span>
                    </p>
                  </div>
                </CardContent>
              </Card>

              {canBook &&
              shipment.status !== 'DELIVERED' &&
              shipment.status !== 'RETURNED' &&
              shipment.status !== 'CANCELLED' ? (
                <Card>
                  <CardContent className="space-y-2.5 p-4 text-xs">
                    <h3 className="text-sm font-semibold text-foreground">Record Tracking Step</h3>
                    <form onSubmit={handleManualUpdate} className="space-y-2">
                      <FormField label="Normalized Status" htmlFor="manual-shipment-status">
                        <SelectField
                          id="manual-shipment-status"
                          value={manualStatus}
                          onValueChange={(value) => setManualStatus(value as ShipmentStatus)}
                          options={[
                            { value: 'PICKED_UP', label: 'PICKED_UP' },
                            { value: 'IN_TRANSIT', label: 'IN_TRANSIT' },
                            { value: 'OUT_FOR_DELIVERY', label: 'OUT_FOR_DELIVERY' },
                            { value: 'DELIVERED', label: 'DELIVERED' },
                            { value: 'FAILED_ATTEMPT', label: 'FAILED_ATTEMPT' },
                            { value: 'RTO_INITIATED', label: 'RTO_INITIATED' },
                            { value: 'RETURNED', label: 'RETURNED' },
                          ]}
                        />
                      </FormField>
                      <FormField label="Hub / Rider Note">
                        <Input
                          value={manualDesc}
                          onChange={(e) => setManualDesc(e.target.value)}
                          placeholder="Parcel delivered at Banani hub..."
                        />
                      </FormField>
                      <Button type="submit" size="sm" disabled={manualEventState.isLoading}>
                        Record Tracking Event
                      </Button>
                    </form>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>

          <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Cancel Shipment</DialogTitle>
                <DialogDescription>
                  Pre-pickup bookings return order to Ready to Ship; in-transit parcels trigger a manual courier check.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCancel} className="space-y-3 text-xs">
                <FormField label="Cancellation Reason">
                  <Textarea
                    required
                    minLength={3}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Seller requested address change before rider pickup..."
                  />
                </FormField>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
                    Close
                  </Button>
                  <Button type="submit" variant="destructive" disabled={cancelState.isLoading}>
                    Confirm Cancel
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
