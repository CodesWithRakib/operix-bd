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
  ENABLED_COURIER_PROVIDER_CODES,
  formatBdtMinor,
  isCourierProviderEnabled,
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
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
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

const COURIER_PROVIDER_LABELS: Record<CourierProviderCode, string> = {
  STEADFAST: 'Steadfast Courier',
  PATHAO: 'Pathao Courier',
  REDX: 'RedX Logistics',
  PAPERFLY: 'Paperfly WINGS (Gated)',
  MANUAL: 'Manual Courier / Rider',
};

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
  const [shipmentsPage, setShipmentsPage] = useState(1);
  const [readyPage, setReadyPage] = useState(1);
  const [settlementsPage, setSettlementsPage] = useState(1);
  const { search, debouncedSearch, setSearch: setTableSearch, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'updatedAt',
      initialSortOrder: 'desc',
    });
  const setSearch = (next: string) => {
    setTableSearch(next);
    setShipmentsPage(1);
    setReadyPage(1);
    setSettlementsPage(1);
  };
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [preflightResult, setPreflightResult] = useState<BulkPreflightResultDto | null>(null);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [providerCode, setProviderCode] = useState<CourierProviderCode>('STEADFAST');
  const [accountLabel, setAccountLabel] = useState('');
  const [ownershipType, setOwnershipType] = useState<CourierOwnershipType>('CLIENT_OWNED');
  const [apiKey, setApiKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [pickupStoreIdInput, setPickupStoreIdInput] = useState('');
  const [pathaoBaseUrl, setPathaoBaseUrl] = useState('https://api-hermes.pathao.com');
  const [pathaoStoreId, setPathaoStoreId] = useState('');
  const [pathaoPassword, setPathaoPassword] = useState('');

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
  const isShipmentTab = tab === 'ACTIVE' || tab === 'FAILED_RTO' || tab === 'UNKNOWN';
  const searchTerm = debouncedSearch.trim() || undefined;

  const shipmentsQuery = useGetShipmentsQuery(
    {
      tenantId: resolvedTenantId,
      boardTab: isShipmentTab ? tab : 'ACTIVE',
      page: shipmentsPage,
      limit: 25,
      search: searchTerm,
      sortBy: 'updatedAt',
      sortOrder,
    },
    { skip: !resolvedTenantId || (!isShipmentTab && !settleModalOpen) },
  );
  const activeCountQuery = useGetShipmentsQuery(
    { tenantId: resolvedTenantId, boardTab: 'ACTIVE', page: 1, limit: 1, search: searchTerm },
    { skip: !resolvedTenantId },
  );
  const failedCountQuery = useGetShipmentsQuery(
    { tenantId: resolvedTenantId, boardTab: 'FAILED_RTO', page: 1, limit: 1, search: searchTerm },
    { skip: !resolvedTenantId },
  );
  const unknownCountQuery = useGetShipmentsQuery(
    { tenantId: resolvedTenantId, boardTab: 'UNKNOWN', page: 1, limit: 1, search: searchTerm },
    { skip: !resolvedTenantId },
  );
  const readyOrdersQuery = useGetOrdersQuery(
    {
      tenantId: resolvedTenantId,
      status: 'READY_TO_SHIP',
      page: readyPage,
      limit: 25,
      search: searchTerm,
    },
    { skip: !resolvedTenantId },
  );
  const settlementsQuery = useGetCourierSettlementsQuery(
    {
      tenantId: resolvedTenantId,
      page: settlementsPage,
      limit: 25,
      search: searchTerm,
    },
    { skip: !resolvedTenantId || !canReconcileSettlement || tab !== 'SETTLEMENTS' },
  );

  const [bookShipment, bookState] = useBookShipmentMutation();
  const [bulkBookShipments, bulkState] = useBulkBookShipmentsMutation();
  const [reconcileShipment, reconcileState] = useReconcileShipmentMutation();
  const [saveCourierAccount, saveAccountState] = useSaveCourierAccountMutation();
  const [recordSettlement, settleState] = useRecordCourierSettlementMutation();

  const accounts = (accountsQuery.data?.data ?? []).filter((a) =>
    isCourierProviderEnabled(a.providerCode),
  );
  const defaultAccountId =
    selectedAccountId ||
    accounts.find((a) => a.isDefault)?.id ||
    accounts[0]?.id ||
    '';

  const displayedShipments = shipmentsQuery.data?.data ?? [];
  const shipmentsPagination = shipmentsQuery.data?.meta?.pagination;
  const readyOrders = readyOrdersQuery.data?.data ?? [];
  const readyPagination = readyOrdersQuery.data?.meta?.pagination;
  const settlementsPagination = settlementsQuery.data?.meta?.pagination;
  const activeCount = activeCountQuery.data?.meta?.pagination?.type === 'offset' ? activeCountQuery.data.meta.pagination.total : 0;
  const failedCount = failedCountQuery.data?.meta?.pagination?.type === 'offset' ? failedCountQuery.data.meta.pagination.total : 0;
  const unknownCount = unknownCountQuery.data?.meta?.pagination?.type === 'offset' ? unknownCountQuery.data.meta.pagination.total : 0;
  const readyCount = readyPagination && 'total' in readyPagination ? readyPagination.total : readyOrders.length;
  const providers = (providersQuery.data?.data ?? []).filter((p) => p.featureEnabled);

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
    if (providerCode === 'STEADFAST' && ownershipType === 'CLIENT_OWNED') {
      credentials.apiKey = apiKey.trim();
      credentials.secretKey = secretKey.trim();
    } else if (providerCode === 'REDX') {
      credentials.accessToken = accessToken.trim();
      if (pickupStoreIdInput.trim()) credentials.pickupStoreId = pickupStoreIdInput.trim();
    } else if (providerCode === 'PATHAO') {
      if (ownershipType === 'CLIENT_OWNED') {
        credentials.clientId = apiKey.trim();
        credentials.clientSecret = secretKey.trim();
        credentials.username = accessToken.trim();
        credentials.password = pathaoPassword.trim();
        if (pathaoBaseUrl.trim()) credentials.baseUrl = pathaoBaseUrl.trim();
        if (pathaoStoreId.trim()) credentials.storeId = pathaoStoreId.trim();
      }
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
      setPathaoPassword('');
      setPathaoStoreId('');
      setPathaoBaseUrl('https://api-hermes.pathao.com');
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

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'staff' ? 'Courier & Dispatch Operations' : 'Courier Tracking & Settlements'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search courier board"
              className="h-8 w-52 text-xs"
              placeholder="Search order #, tracking, ref..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {(me?.tenants.length ?? 0) > 1 ? (
              <SelectField
                aria-label="Filter courier tenant"
                size="sm"
                value={resolvedTenantId}
                onValueChange={(value) => dispatch(setActiveTenantId(value))}
                options={(me?.tenants ?? []).map((t) => ({ value: t.id, label: t.name }))}
                className="w-44"
              />
            ) : null}

            {accounts.length > 0 ? (
              <SelectField
                aria-label="Default dispatch courier account"
                size="sm"
                value={defaultAccountId}
                onValueChange={setSelectedAccountId}
                options={accounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.accountLabel} (${acc.providerCode})`,
                }))}
                className="w-56"
              />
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
            'rounded-xl border-0 px-3.5 py-2.5 text-xs',
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-rose-800',
          )}
        >
          {banner.text}
        </div>
      ) : null}

      {unknownCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-0 bg-violet-50/80 px-4 py-2.5 text-xs text-violet-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-violet-700" aria-hidden="true" />
            <span>
              <strong>{unknownCount}</strong> shipment(s) returned timeout/ambiguous status (
              <code>UNKNOWN</code>). Reconcile before retrying to avoid duplicate parcels.
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setTab('UNKNOWN');
              setShipmentsPage(1);
            }}
            className="border-violet-200/70 bg-card text-violet-900"
          >
            Review Unknown ({unknownCount})
          </Button>
        </div>
      ) : null}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            type="single"
            aria-label="Courier board section"
            value={tab}
            onValueChange={(value) => {
              if (value) {
                setTab(value as CourierTabKey);
                setShipmentsPage(1);
              }
            }}
          >
            <ToggleGroupItem value="READY_TO_SHIP">Ready to Ship ({readyCount})</ToggleGroupItem>
            <ToggleGroupItem value="ACTIVE">
              Booked / In Transit ({activeCount})
            </ToggleGroupItem>
            <ToggleGroupItem value="FAILED_RTO">
              Failed / RTO ({failedCount})
            </ToggleGroupItem>
            <ToggleGroupItem
              value="UNKNOWN"
              className={cn(
                tab !== 'UNKNOWN' && unknownCount > 0 && 'text-violet-800',
              )}
            >
              Unknown / Needs Reconciliation ({unknownCount})
            </ToggleGroupItem>
            {canReconcileSettlement ? (
              <ToggleGroupItem value="SETTLEMENTS">Settlements Reconciliation</ToggleGroupItem>
            ) : null}
          </ToggleGroup>

          {isShipmentTab ? (
            <SelectField
              aria-label="Sort shipments"
              size="sm"
              className="w-44"
              value={sortOrder}
              onValueChange={(val) => {
                sorting.onSortChange('updatedAt', val as 'asc' | 'desc');
                setShipmentsPage(1);
              }}
              options={[
                { value: 'desc', label: 'Newest Updated' },
                { value: 'asc', label: 'Oldest Updated' },
              ]}
            />
          ) : null}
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
                    <div className="divide-y divide-border/35">
                      {readyOrders.map((ord) => {
                        const checked = selectedOrderIds.includes(ord.id);
                        return (
                          <div
                            key={ord.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="flex items-center gap-3">
                              {canBook ? (
                                <Checkbox
                                  aria-label={`Select order ${ord.orderNumber}`}
                                  checked={checked}
                                  onCheckedChange={(isChecked) => {
                                    setSelectedOrderIds((prev) =>
                                      isChecked === true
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
                  {readyPagination && readyPagination.type === 'offset' ? (
                    <PaginationBar
                      page={readyPagination.page}
                      totalPages={readyPagination.totalPages}
                      total={readyPagination.total}
                      onPageChange={setReadyPage}
                    />
                  ) : null}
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
                <Card className="overflow-hidden">
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Reference</TableHead>
                          <TableHead>Courier</TableHead>
                          <TableHead>Shipment / Order</TableHead>
                          <TableHead>COD Collected</TableHead>
                          <TableHead>Courier Fee</TableHead>
                          <TableHead>Net Payout</TableHead>
                          <TableHead>Settled At</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(settlementsQuery.data?.data ?? []).length === 0 ? (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                              No courier COD settlements recorded yet.
                            </TableCell>
                          </TableRow>
                        ) : (
                          (settlementsQuery.data?.data ?? []).map((stl) => (
                            <TableRow key={stl.id}>
                              <TableCell className="font-mono font-semibold text-foreground">
                                {stl.settlementReference}
                              </TableCell>
                              <TableCell>{stl.providerName}</TableCell>
                              <TableCell className="font-mono text-[11px]">
                                {stl.orderNumber ?? 'Batch'} {stl.trackingNumber ? `(${stl.trackingNumber})` : ''}
                              </TableCell>
                              <TableCell className="font-mono">
                                {formatBdtMinor(stl.codCollectedMinor, 'en')}
                              </TableCell>
                              <TableCell className="font-mono text-muted-foreground">
                                - {formatBdtMinor(stl.courierFeeMinor, 'en')}
                              </TableCell>
                              <TableCell className="font-mono font-semibold text-emerald-700">
                                {formatBdtMinor(stl.netPayoutMinor, 'en')}
                              </TableCell>
                              <TableCell className="text-[11px] text-muted-foreground">
                                {new Date(stl.settledAt).toLocaleString()}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                    {settlementsPagination && settlementsPagination.type === 'offset' ? (
                      <PaginationBar
                        page={settlementsPagination.page}
                        totalPages={settlementsPagination.totalPages}
                        total={settlementsPagination.total}
                        onPageChange={setSettlementsPage}
                      />
                    ) : null}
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
                    <div className="divide-y divide-border/35">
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
                                className="border-violet-200/70 text-violet-900"
                              >
                                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Reconcile Now
                              </Button>
                            ) : (
                              <Button size="sm" variant="outline" asChild>
                                <Link
                                  href={
                                    mode === 'staff'
                                      ? `/app/operations/shipments/${s.id}`
                                      : `/portal/orders/${s.orderId}`
                                  }
                                >
                                  Inspect
                                </Link>
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {shipmentsPagination && shipmentsPagination.type === 'offset' ? (
                    <PaginationBar
                      page={shipmentsPagination.page}
                      totalPages={shipmentsPagination.totalPages}
                      total={shipmentsPagination.total}
                      onPageChange={setShipmentsPage}
                    />
                  ) : null}
                </CardContent>
              </Card>
            )}
        </StateBoundary>
      </div>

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
              <div className="flex items-center gap-2 rounded-xl border-0 bg-emerald-50/80 p-3 text-emerald-900">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  <strong>{preflightResult.acceptedOrderIds.length}</strong> order(s) ready to queue.
                </span>
              </div>
              {preflightResult.rejected.length > 0 ? (
                <div className="space-y-1.5 rounded-xl border-0 bg-rose-50/80 p-3">
                  <p className="font-semibold text-rose-800">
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

      <Sheet open={accountModalOpen} onOpenChange={setAccountModalOpen}>
        <SheetContent side="right" className="max-w-lg">
          <SheetHeader>
            <SheetTitle>Courier Accounts & Credentials</SheetTitle>
            <SheetDescription>
              Credentials are encrypted at rest with AES-256-GCM and never returned in plaintext.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4 text-xs">
            <div className="space-y-1.5">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-2 rounded-xl border-0 bg-muted/45 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">{acc.accountLabel}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {acc.providerName} · {acc.ownershipType}
                      {acc.hasCredentials ? ' · Encrypted creds stored' : ' · No API key required'}
                    </p>
                  </div>
                  <StatusBadge status={acc.status} />
                </div>
              ))}
            </div>

            {canManageAccounts ? (
              <form onSubmit={handleSaveAccount} className="space-y-3 border-t border-border/35 pt-3">
                <p className="font-semibold text-foreground">Add Courier Account</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <FormField label="Provider" htmlFor="acc-provider">
                    <SelectField
                      id="acc-provider"
                      value={providerCode}
                      onValueChange={(value) => setProviderCode(value as CourierProviderCode)}
                      options={ENABLED_COURIER_PROVIDER_CODES.map((code) => ({
                        value: code,
                        label: COURIER_PROVIDER_LABELS[code],
                      }))}
                    />
                  </FormField>
                  <FormField label="Ownership" htmlFor="acc-ownership">
                    <SelectField
                      id="acc-ownership"
                      value={ownershipType}
                      onValueChange={(value) => setOwnershipType(value as CourierOwnershipType)}
                      options={[
                        { value: 'CLIENT_OWNED', label: 'Client Owned' },
                        { value: 'OPERIX_OWNED', label: 'Operix Managed' },
                      ]}
                    />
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
                {providerCode === 'STEADFAST' && ownershipType === 'OPERIX_OWNED' ? (
                  <p className="text-xs text-muted-foreground rounded-md bg-muted/60 p-2.5">
                    Platform-managed credentials are configured in the server environment. No client
                    credentials needed.
                  </p>
                ) : providerCode === 'STEADFAST' ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  <div className="space-y-3">
                    {ownershipType === 'OPERIX_OWNED' ? (
                      <p className="text-xs text-muted-foreground rounded-md bg-muted/60 p-2.5">
                        Platform-managed credentials are configured in the server environment. No client
                        credentials needed.
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <FormField label="Username (Email)">
                            <Input
                              required
                              type="email"
                              value={accessToken}
                              onChange={(e) => setAccessToken(e.target.value)}
                              placeholder="merchant@example.com"
                            />
                          </FormField>
                          <FormField label="Password">
                            <Input
                              required
                              type="password"
                              value={pathaoPassword}
                              onChange={(e) => setPathaoPassword(e.target.value)}
                            />
                          </FormField>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <FormField label="Environment">
                            <select
                              className="flex h-9 w-full rounded-md border border-border/50 bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              value={pathaoBaseUrl}
                              onChange={(e) => setPathaoBaseUrl(e.target.value)}
                            >
                              <option value="https://api-hermes.pathao.com">Production</option>
                              <option value="https://courier-api-sandbox.pathao.com">Sandbox</option>
                            </select>
                          </FormField>
                          <FormField label="Store ID (optional)">
                            <Input
                              value={pathaoStoreId}
                              onChange={(e) => setPathaoStoreId(e.target.value)}
                              placeholder="Auto-resolved if blank"
                            />
                          </FormField>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
                <Button type="submit" size="sm" disabled={saveAccountState.isLoading}>
                  Save Encrypted Account
                </Button>
              </form>
            ) : null}
          </SheetBody>
        </SheetContent>
      </Sheet>

      <Sheet open={settleModalOpen} onOpenChange={setSettleModalOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Record Courier COD Settlement</SheetTitle>
            <SheetDescription>
              Net payout is computed server-side (`COD Collected - Courier Fee`).
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleRecordSettlement} className="flex flex-1 flex-col text-xs">
            <SheetBody className="space-y-3">
              <FormField label="Courier Provider" htmlFor="settle-provider">
                <SelectField
                  id="settle-provider"
                  value={settleProviderId || providers.find((p) => p.isActive)?.id || ''}
                  placeholder="Select courier provider..."
                  onValueChange={setSettleProviderId}
                  options={providers
                    .filter((p) => p.isActive)
                    .map((p) => ({ value: p.id, label: p.name }))}
                />
              </FormField>
              <FormField label="Optional Linked Shipment" htmlFor="settle-shipment">
                <SelectField
                  id="settle-shipment"
                  value={settleShipmentId}
                  onValueChange={setSettleShipmentId}
                  options={[
                    { value: '', label: 'Batch settlement (no single shipment)' },
                    ...displayedShipments.map((s) => ({
                      value: s.id,
                      label: `${s.orderNumber} · ${s.trackingNumber ?? s.id.slice(0, 8)}`,
                    })),
                  ]}
                />
              </FormField>
              <FormField label="Settlement Reference">
                <Input
                  required
                  value={settleRef}
                  onChange={(e) => setSettleRef(e.target.value)}
                  placeholder="e.g. SF-STL-2026-0002"
                />
              </FormField>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
            </SheetBody>
            <SheetFooter>
              <Button variant="outline" type="button" onClick={() => setSettleModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={settleState.isLoading}>
                Save Settlement
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
