'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  PackageCheck,
  RefreshCw,
  Truck,
} from 'lucide-react';
import {
  formatBdtMinor,
  parseBdtStringToMinor,
  type BulkPreflightResultDto,
  type CourierOwnershipType,
  type CourierProviderCode,
  type PermissionKey,
  type ShipmentDto,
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
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetOrdersQuery } from '../../orders/api/orders.api';
import {
  useBookShipmentMutation,
  useBulkBookShipmentsMutation,
  useGetCourierAccountsQuery,
  useGetCourierProvidersQuery,
  useGetCourierSettlementsQuery,
  useGetShipmentsQuery,
  useReconcileShipmentMutation,
  useRecordCourierSettlementMutation,
  useSaveCourierAccountMutation,
} from '../api/courier.api';

type CourierTabKey = 'READY_TO_SHIP' | 'ACTIVE' | 'FAILED_RTO' | 'UNKNOWN' | 'SETTLEMENTS';

export function filterShipmentsForBoardTab(
  shipments: readonly ShipmentDto[],
  tab: Exclude<CourierTabKey, 'READY_TO_SHIP' | 'SETTLEMENTS'>,
): ShipmentDto[] {
  return shipments.filter((s) => {
    if (tab === 'UNKNOWN') {
      return s.status === 'UNKNOWN' || s.reconciliationRequired;
    }
    if (tab === 'FAILED_RTO') {
      return (
        s.status === 'FAILED_ATTEMPT' ||
        s.status === 'RTO_INITIATED' ||
        s.status === 'RETURNED' ||
        s.status === 'CANCELLED'
      );
    }
    return (
      !s.reconciliationRequired &&
      s.status !== 'UNKNOWN' &&
      s.status !== 'FAILED_ATTEMPT' &&
      s.status !== 'RTO_INITIATED' &&
      s.status !== 'RETURNED' &&
      s.status !== 'CANCELLED'
    );
  });
}

function errMsg(err: unknown): string {
  return parseRtkError(err)?.message ?? 'Unable to complete request.';
}

export function CourierBoardView({ mode }: { mode: 'staff' | 'portal' }) {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canBook = permSet.has('courier.shipments.book');
  const canManageAccounts = permSet.has('courier.accounts.manage');
  const canReconcileSettlement = permSet.has('courier.settlements.reconcile');

  const [tab, setTab] = useState<CourierTabKey>(mode === 'staff' ? 'READY_TO_SHIP' : 'ACTIVE');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [preflightResult, setPreflightResult] = useState<BulkPreflightResultDto | null>(null);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [providerCode, setProviderCode] = useState<CourierProviderCode>('MANUAL');
  const [accountLabel, setAccountLabel] = useState('');
  const [ownershipType, setOwnershipType] = useState<CourierOwnershipType>('CLIENT_OWNED');
  const [apiKey, setApiKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [pickupStoreIdInput, setPickupStoreIdInput] = useState('');

  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [settleProviderId, setSettleProviderId] = useState('');
  const [settleShipmentId, setSettleShipmentId] = useState('');
  const [settleRef, setSettleRef] = useState('');
  const [codCollectedBdt, setCodCollectedBdt] = useState('');
  const [courierFeeBdt, setCourierFeeBdt] = useState('');

  const providersQuery = useGetCourierProvidersQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const accountsQuery = useGetCourierAccountsQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const shipmentsQuery = useGetShipmentsQuery(
    { tenantId: resolvedTenantId, page: 1, limit: 100 },
    { skip: !resolvedTenantId },
  );
  const readyOrdersQuery = useGetOrdersQuery(
    { tenantId: resolvedTenantId, status: 'READY_TO_SHIP', page: 1, limit: 50 },
    { skip: !resolvedTenantId },
  );
  const settlementsQuery = useGetCourierSettlementsQuery(
    { tenantId: resolvedTenantId, page: 1, limit: 50 },
    { skip: !resolvedTenantId || !canReconcileSettlement },
  );

  const [bookShipment, bookState] = useBookShipmentMutation();
  const [bulkBookShipments, bulkState] = useBulkBookShipmentsMutation();
  const [reconcileShipment, reconcileState] = useReconcileShipmentMutation();
  const [saveCourierAccount, saveAccountState] = useSaveCourierAccountMutation();
  const [recordSettlement, settleState] = useRecordCourierSettlementMutation();

  const accounts = accountsQuery.data?.data ?? [];
  const defaultAccountId =
    selectedAccountId ||
    accounts.find((a) => a.isDefault)?.id ||
    accounts[0]?.id ||
    '';

  const allShipments = shipmentsQuery.data?.data ?? [];
  const unknownShipments = filterShipmentsForBoardTab(allShipments, 'UNKNOWN');
  const readyOrders = readyOrdersQuery.data?.data ?? [];
  const providers = providersQuery.data?.data ?? [];

  const handleSingleBook = async (orderId: string) => {
    if (!defaultAccountId) {
      setBanner({ tone: 'err', text: 'Configure a courier account before booking shipments.' });
      return;
    }
    setBanner(null);
    try {
      const res = await bookShipment({
        tenantId: resolvedTenantId,
        body: { orderId, courierAccountId: defaultAccountId, parcelWeightGrams: 500 },
      }).unwrap();
      if (res.data.reconciliationRequired || res.data.status === 'UNKNOWN') {
        setBanner({
          tone: 'err',
          text: `Courier response timed out for ${res.data.orderNumber}. Marked UNKNOWN — reconcile instead of re-booking.`,
        });
        setTab('UNKNOWN');
      } else {
        setBanner({
          tone: 'ok',
          text: `Booked ${res.data.orderNumber} via ${res.data.providerName} · Tracking ${res.data.trackingNumber ?? res.data.id}`,
        });
      }
      setSelectedOrderIds((prev) => prev.filter((id) => id !== orderId));
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleBulkPreflight = async (dryRun: boolean) => {
    if (!defaultAccountId || selectedOrderIds.length === 0) {
      return;
    }
    setBanner(null);
    try {
      const res = await bulkBookShipments({
        tenantId: resolvedTenantId,
        body: {
          orderIds: selectedOrderIds,
          courierAccountId: defaultAccountId,
          dryRun,
        },
      }).unwrap();
      setPreflightResult(res.data);
      if (!dryRun) {
        setBanner({
          tone: 'ok',
          text: `Queued ${res.data.enqueuedCount} shipment(s) cleanly (Batch ${res.data.batchId.slice(0, 8)}).`,
        });
        setBulkModalOpen(false);
        setSelectedOrderIds([]);
        setPreflightResult(null);
        setTab('ACTIVE');
      }
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleReconcile = async (shipmentId: string) => {
    setBanner(null);
    try {
      const res = await reconcileShipment({
        tenantId: resolvedTenantId,
        shipmentId,
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Reconciled ${res.data.orderNumber}: status ${res.data.status}${res.data.trackingNumber ? ` (${res.data.trackingNumber})` : ''}`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const credentials: Record<string, string> = {};
    if (providerCode === 'STEADFAST') {
      credentials.apiKey = apiKey.trim();
      credentials.secretKey = secretKey.trim();
    } else if (providerCode === 'REDX') {
      credentials.accessToken = accessToken.trim();
      if (pickupStoreIdInput.trim()) credentials.pickupStoreId = pickupStoreIdInput.trim();
    } else if (providerCode === 'PATHAO') {
      credentials.clientId = apiKey.trim();
      credentials.clientSecret = secretKey.trim();
      credentials.username = accessToken.trim();
      credentials.password = pickupStoreIdInput.trim();
    }

    try {
      const saved = await saveCourierAccount({
        tenantId: resolvedTenantId,
        body: {
          providerCode,
          accountLabel: accountLabel.trim(),
          ownershipType,
          credentials,
          isDefault: accounts.length === 0,
        },
      }).unwrap();
      setSelectedAccountId(saved.data.id);
      setAccountLabel('');
      setApiKey('');
      setSecretKey('');
      setAccessToken('');
      setPickupStoreIdInput('');
      setAccountModalOpen(false);
      setBanner({
        tone: 'ok',
        text: `Saved encrypted courier account "${saved.data.accountLabel}".`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: errMsg(err) });
    }
  };

  const handleRecordSettlement = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const codMinor = parseBdtStringToMinor(codCollectedBdt);
      const feeMinor = parseBdtStringToMinor(courierFeeBdt);
      const chosenProvider = settleProviderId || providers.find((p) => p.isActive)?.id || '';
      await recordSettlement({
        tenantId: resolvedTenantId,
        body: {
          courierProviderId: chosenProvider,
          ...(settleShipmentId ? { shipmentId: settleShipmentId } : {}),
          settlementReference: settleRef.trim(),
          codCollectedMinor: codMinor,
          courierFeeMinor: feeMinor,
          settledAt: new Date().toISOString(),
        },
      }).unwrap();
      setSettleRef('');
      setCodCollectedBdt('');
      setCourierFeeBdt('');
      setSettleShipmentId('');
      setSettleModalOpen(false);
      setBanner({ tone: 'ok', text: 'Courier COD settlement recorded cleanly.' });
    } catch (err) {
      setBanner({ tone: 'err', text: err instanceof Error ? err.message : errMsg(err) });
    }
  };

  const displayedShipments =
    tab === 'READY_TO_SHIP' || tab === 'SETTLEMENTS'
      ? []
      : filterShipmentsForBoardTab(allShipments, tab);

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'staff' ? 'Courier & Dispatch Operations' : 'Courier Tracking & Settlements'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(me?.tenants.length ?? 0) > 1 ? (
              <NativeSelect
                aria-label="Filter courier tenant"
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

            {accounts.length > 0 ? (
              <NativeSelect
                aria-label="Default dispatch courier account"
                value={defaultAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="w-56"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.accountLabel} ({acc.providerCode})
                  </option>
                ))}
              </NativeSelect>
            ) : null}

            <Button variant="outline" size="sm" onClick={() => setAccountModalOpen(true)}>
              <Building2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Accounts ({accounts.length})
            </Button>

            {canBook && selectedOrderIds.length > 0 ? (
              <Button
                size="sm"
                onClick={() => {
                  setBulkModalOpen(true);
                  void handleBulkPreflight(true);
                }}
              >
                <PackageCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Bulk Book ({selectedOrderIds.length})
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

      {unknownShipments.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-300/70 bg-violet-50/70 px-4 py-2.5 text-xs text-violet-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-violet-700" aria-hidden="true" />
            <span>
              <strong>{unknownShipments.length}</strong> shipment(s) returned timeout/ambiguous status (
              <code>UNKNOWN</code>). Reconcile before retrying to avoid duplicate parcels.
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setTab('UNKNOWN')}
            className="border-violet-300 bg-background text-violet-900"
          >
            Review Unknown ({unknownShipments.length})
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2.5">
        {(
          [
            { key: 'READY_TO_SHIP', label: `Ready to Ship (${readyOrders.length})` },
            {
              key: 'ACTIVE',
              label: `Booked / In Transit (${filterShipmentsForBoardTab(allShipments, 'ACTIVE').length})`,
            },
            {
              key: 'FAILED_RTO',
              label: `Failed / RTO (${filterShipmentsForBoardTab(allShipments, 'FAILED_RTO').length})`,
            },
            {
              key: 'UNKNOWN',
              label: `Unknown / Needs Reconciliation (${unknownShipments.length})`,
            },
            ...(canReconcileSettlement
              ? [{ key: 'SETTLEMENTS' as const, label: 'Settlements Reconciliation' }]
              : []),
          ] as const
        ).map((item) => (
          <Button
            key={item.key}
            size="sm"
            variant={tab === item.key ? 'default' : 'outline'}
            onClick={() => setTab(item.key)}
            className={cn(
              item.key === 'UNKNOWN' &&
                tab !== 'UNKNOWN' &&
                unknownShipments.length > 0 &&
                'border-violet-300 text-violet-800',
            )}
          >
            {item.label}
          </Button>
        ))}
      </div>

      <StateBoundary
        isLoading={shipmentsQuery.isLoading}
        isForbidden={parseRtkError(shipmentsQuery.error)?.code === 'PERMISSION_DENIED'}
        errorMessage={
          shipmentsQuery.isError
            ? (parseRtkError(shipmentsQuery.error)?.message ?? 'Failed to load shipments.')
            : null
        }
      >
        {tab === 'READY_TO_SHIP' ? (
          <Card>
            <CardContent className="p-0">
              {readyOrders.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No orders in Ready-to-Ship queue right now.
                </div>
              ) : (
                <div className="divide-y divide-border/50">
                  {readyOrders.map((ord) => {
                    const checked = selectedOrderIds.includes(ord.id);
                    return (
                      <div
                        key={ord.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="flex items-center gap-3">
                          {canBook ? (
                            <input
                              type="checkbox"
                              aria-label={`Select order ${ord.orderNumber}`}
                              checked={checked}
                              onChange={(e) => {
                                setSelectedOrderIds((prev) =>
                                  e.target.checked
                                    ? [...prev, ord.id]
                                    : prev.filter((id) => id !== ord.id),
                                );
                              }}
                            />
                          ) : null}
                          <div>
                            <Link
                              href={
                                mode === 'staff'
                                  ? `/app/operations/orders/${ord.id}`
                                  : `/portal/orders/${ord.id}`
                              }
                              className="font-mono font-semibold text-foreground hover:underline"
                            >
                              {ord.orderNumber}
                            </Link>
                            <p className="text-[11px] text-muted-foreground">
                              {ord.customerDisplayName} · {ord.itemCount} item(s) · {ord.paymentMethod}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <span className="font-mono font-medium text-foreground">
                            COD {formatBdtMinor(ord.codCollectibleMinor, 'en')}
                          </span>
                          <StatusBadge status={ord.status} />
                          {canBook ? (
                            <Button
                              size="sm"
                              disabled={bookState.isLoading || !defaultAccountId}
                              onClick={() => void handleSingleBook(ord.id)}
                            >
                              <Truck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              Book Courier
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        ) : tab === 'SETTLEMENTS' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                Append-only courier COD collection & deduction ledger (separate from Operix SaaS billing).
              </p>
              <Button size="sm" onClick={() => setSettleModalOpen(true)}>
                <Banknote className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Record Settlement
              </Button>
            </div>
            <Card>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border/60 bg-muted/30 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Reference</th>
                      <th className="px-4 py-2.5 font-medium">Courier</th>
                      <th className="px-4 py-2.5 font-medium">Shipment / Order</th>
                      <th className="px-4 py-2.5 font-medium">COD Collected</th>
                      <th className="px-4 py-2.5 font-medium">Courier Fee</th>
                      <th className="px-4 py-2.5 font-medium">Net Payout</th>
                      <th className="px-4 py-2.5 font-medium">Settled At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {(settlementsQuery.data?.data ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                          No courier COD settlements recorded yet.
                        </td>
                      </tr>
                    ) : (
                      (settlementsQuery.data?.data ?? []).map((stl) => (
                        <tr key={stl.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-foreground">
                            {stl.settlementReference}
                          </td>
                          <td className="px-4 py-2.5">{stl.providerName}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {stl.orderNumber ?? 'Batch'} {stl.trackingNumber ? `(${stl.trackingNumber})` : ''}
                          </td>
                          <td className="px-4 py-2.5 font-mono">
                            {formatBdtMinor(stl.codCollectedMinor, 'en')}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-muted-foreground">
                            - {formatBdtMinor(stl.courierFeeMinor, 'en')}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-emerald-700">
                            {formatBdtMinor(stl.netPayoutMinor, 'en')}
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-muted-foreground">
                            {new Date(stl.settledAt).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
        ) : (
          <Card>
            <CardContent className="p-0">
              {displayedShipments.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No shipments in this queue state.
                </div>
              ) : (
                <div className="divide-y divide-border/50">
                  {displayedShipments.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={
                              mode === 'staff'
                                ? `/app/operations/shipments/${s.id}`
                                : `/portal/orders/${s.orderId}`
                            }
                            className="font-mono font-semibold text-foreground hover:underline"
                          >
                            {s.trackingNumber ?? s.id.slice(0, 8)}
                          </Link>
                          <StatusBadge status={s.status} />
                          {s.reconciliationRequired ? (
                            <Badge tone="unknown">Reconciliation Required</Badge>
                          ) : null}
                          <Badge tone="neutral">{s.providerName}</Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Order {s.orderNumber} · {s.customerName} ({s.recipientArea}, {s.recipientDistrict})
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-foreground">
                          COD {formatBdtMinor(s.codAmountMinor, 'en')}
                        </span>
                        {(s.status === 'UNKNOWN' || s.reconciliationRequired) && canBook ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={reconcileState.isLoading}
                            onClick={() => void handleReconcile(s.id)}
                            className="border-violet-300 text-violet-900"
                          >
                            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Reconcile Now
                          </Button>
                        ) : (
                          <Link
                            href={
                              mode === 'staff'
                                ? `/app/operations/shipments/${s.id}`
                                : `/portal/orders/${s.orderId}`
                            }
                          >
                            <Button size="sm" variant="outline">
                              Inspect
                            </Button>
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </StateBoundary>

      <Dialog open={bulkModalOpen} onOpenChange={setBulkModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bulk Booking Preflight Check</DialogTitle>
            <DialogDescription>
              Orders missing phone/area or already booked are skipped safely before queuing courier jobs.
            </DialogDescription>
          </DialogHeader>
          {preflightResult ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  <strong>{preflightResult.acceptedOrderIds.length}</strong> order(s) ready to queue.
                </span>
              </div>
              {preflightResult.rejected.length > 0 ? (
                <div className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5">
                  <p className="font-semibold text-destructive">
                    Excluded ({preflightResult.rejected.length}):
                  </p>
                  {preflightResult.rejected.map((rej) => (
                    <p key={rej.orderId} className="text-[11px] text-foreground">
                      <span className="font-mono">{rej.orderNumber ?? rej.orderId}</span>: {rej.reason}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Running preflight validation...</p>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setBulkModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                bulkState.isLoading ||
                !preflightResult ||
                preflightResult.acceptedOrderIds.length === 0
              }
              onClick={() => void handleBulkPreflight(false)}
            >
              Confirm & Queue ({preflightResult?.acceptedOrderIds.length ?? 0})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={accountModalOpen} onOpenChange={setAccountModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Courier Accounts & Credentials</DialogTitle>
            <DialogDescription>
              Credentials are encrypted at rest with AES-256-GCM and never returned in plaintext.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2"
                >
                  <div>
                    <p className="font-semibold text-foreground">{acc.accountLabel}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {acc.providerName} · {acc.ownershipType}
                      {acc.hasCredentials ? ' · Encrypted creds stored' : ' · No API key required'}
                    </p>
                  </div>
                  <StatusBadge status={acc.status} />
                </div>
              ))}
            </div>

            {canManageAccounts ? (
              <form onSubmit={handleSaveAccount} className="space-y-2.5 border-t border-border/60 pt-3">
                <p className="font-semibold text-foreground">Add Courier Account</p>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Provider">
                    <NativeSelect
                      value={providerCode}
                      onChange={(e) => setProviderCode(e.target.value as CourierProviderCode)}
                    >
                      <option value="MANUAL">Manual Courier / Rider</option>
                      <option value="STEADFAST">Steadfast Courier</option>
                      <option value="PATHAO">Pathao Courier</option>
                      <option value="REDX">RedX Logistics</option>
                      <option value="PAPERFLY">Paperfly WINGS (Gated)</option>
                    </NativeSelect>
                  </FormField>
                  <FormField label="Ownership">
                    <NativeSelect
                      value={ownershipType}
                      onChange={(e) => setOwnershipType(e.target.value as CourierOwnershipType)}
                    >
                      <option value="CLIENT_OWNED">Client Owned</option>
                      <option value="OPERIX_OWNED">Operix Managed</option>
                    </NativeSelect>
                  </FormField>
                </div>
                <FormField label="Account Label">
                  <Input
                    required
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder="e.g. Dhaka Style Hub — Steadfast"
                  />
                </FormField>
                {providerCode === 'STEADFAST' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <FormField label="Api-Key">
                      <Input required value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                    </FormField>
                    <FormField label="Secret-Key">
                      <Input
                        required
                        type="password"
                        value={secretKey}
                        onChange={(e) => setSecretKey(e.target.value)}
                      />
                    </FormField>
                  </div>
                ) : providerCode === 'REDX' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <FormField label="Bearer Access Token">
                      <Input
                        required
                        type="password"
                        value={accessToken}
                        onChange={(e) => setAccessToken(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Pickup Store ID">
                      <Input
                        value={pickupStoreIdInput}
                        onChange={(e) => setPickupStoreIdInput(e.target.value)}
                      />
                    </FormField>
                  </div>
                ) : providerCode === 'PATHAO' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <FormField label="Client ID">
                      <Input required value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                    </FormField>
                    <FormField label="Client Secret">
                      <Input
                        required
                        type="password"
                        value={secretKey}
                        onChange={(e) => setSecretKey(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Username">
                      <Input
                        required
                        value={accessToken}
                        onChange={(e) => setAccessToken(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Password">
                      <Input
                        required
                        type="password"
                        value={pickupStoreIdInput}
                        onChange={(e) => setPickupStoreIdInput(e.target.value)}
                      />
                    </FormField>
                  </div>
                ) : null}
                <Button type="submit" size="sm" disabled={saveAccountState.isLoading}>
                  Save Encrypted Account
                </Button>
              </form>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={settleModalOpen} onOpenChange={setSettleModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record Courier COD Settlement</DialogTitle>
            <DialogDescription>
              Net payout is computed server-side (`COD Collected - Courier Fee`).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordSettlement} className="space-y-2.5 text-xs">
            <FormField label="Courier Provider">
              <NativeSelect
                value={settleProviderId || providers.find((p) => p.isActive)?.id || ''}
                onChange={(e) => setSettleProviderId(e.target.value)}
              >
                {providers
                  .filter((p) => p.isActive)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </NativeSelect>
            </FormField>
            <FormField label="Optional Linked Shipment">
              <NativeSelect
                value={settleShipmentId}
                onChange={(e) => setSettleShipmentId(e.target.value)}
              >
                <option value="">Batch settlement (no single shipment)</option>
                {allShipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.orderNumber} · {s.trackingNumber ?? s.id.slice(0, 8)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Settlement Reference">
              <Input
                required
                value={settleRef}
                onChange={(e) => setSettleRef(e.target.value)}
                placeholder="e.g. SF-STL-2026-0002"
              />
            </FormField>
            <div className="grid grid-cols-2 gap-2">
              <FormField label="COD Collected (BDT)">
                <Input
                  required
                  value={codCollectedBdt}
                  onChange={(e) => setCodCollectedBdt(e.target.value)}
                  placeholder="2520.00"
                />
              </FormField>
              <FormField label="Courier Fee (BDT)">
                <Input
                  required
                  value={courierFeeBdt}
                  onChange={(e) => setCourierFeeBdt(e.target.value)}
                  placeholder="110.00"
                />
              </FormField>
            </div>
            <DialogFooter>
              <Button variant="outline" type="button" onClick={() => setSettleModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={settleState.isLoading}>
                Save Settlement
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
