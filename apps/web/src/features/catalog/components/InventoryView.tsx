'use client';

import { useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import type {
  InventoryMovementDto,
  InventoryMovementType,
  PermissionKey,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DataTable,
  Input,
  PageHeader,
  PaginationBar,
  SelectField,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetInventoryMovementsQuery, useGetProductsQuery } from '../api/catalog.api';
import { StockAdjustModal } from './StockAdjustModal';

export function InventoryView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canAdjustStock = permSet.has('catalog.inventory.adjust');

  const [lowStockPage, setLowStockPage] = useState(1);
  const [movementType, setMovementType] = useState<InventoryMovementType | ''>('');
  const [stockTarget, setStockTarget] = useState<{
    productId: string;
    variantId: string;
    sku: string;
    productName: string;
    currentStock: number;
  } | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const lowStockQuery = useGetProductsQuery(
    { tenantId: resolvedTenantId, page: lowStockPage, limit: 12, lowStockOnly: true },
    { skip: !resolvedTenantId },
  );
  const movementsQuery = useGetInventoryMovementsQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 25,
      movementType: movementType || undefined,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !resolvedTenantId },
  );

  const lowStockVariants = (lowStockQuery.data?.data ?? []).flatMap((p) =>
    p.variants
      .filter((v) => v.isLowStock && v.isActive)
      .map((v) => ({ ...v, productName: p.name })),
  );
  const lowStockPagination = lowStockQuery.data?.meta?.pagination;
  const lowStockOffset =
    lowStockPagination && lowStockPagination.type === 'offset' ? lowStockPagination : null;

  const movements = movementsQuery.data?.data ?? [];
  const pagination = movementsQuery.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const parsedErr = parseRtkError(movementsQuery.error);

  const columns: DataTableColumn<InventoryMovementDto>[] = [
    {
      key: 'sku',
      header: 'SKU & Product',
      sortable: true,
      sortKey: 'sku',
      render: (m) => (
        <div>
          <p className="font-mono text-xs font-medium text-foreground">{m.sku}</p>
          <p className="text-[11px] text-muted-foreground">
            {m.productName} ({m.variantName})
          </p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Movement Type',
      sortable: true,
      sortKey: 'movementType',
      render: (m) => (
        <Badge tone={m.quantityDelta > 0 ? 'success' : 'warning'}>{m.movementType}</Badge>
      ),
    },
    {
      key: 'delta',
      header: 'Delta',
      sortable: true,
      sortKey: 'quantityDelta',
      render: (m) => (
        <span
          className={`font-mono text-xs font-semibold ${
            m.quantityDelta > 0 ? 'text-emerald-600' : 'text-amber-700'
          }`}
        >
          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
        </span>
      ),
    },
    {
      key: 'balance',
      header: 'Balance After',
      sortable: true,
      sortKey: 'balanceAfter',
      render: (m) => <span className="font-mono text-xs font-medium">{m.balanceAfter}</span>,
    },
    {
      key: 'reason',
      header: 'Reason & Actor',
      sortable: true,
      sortKey: 'createdAt',
      render: (m) => (
        <div className="text-xs">
          <p className="text-foreground">{m.reason}</p>
          <p className="text-[11px] text-muted-foreground">
            {m.actorUserName ?? 'System'} · {new Date(m.createdAt).toLocaleString()}
          </p>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory Alerts & Movement Ledger"
        description="Track low-stock thresholds and audit every append-only stock reserve, adjustment, and release."
        actions={
          (me?.tenants.length ?? 0) > 0 ? (
            <SelectField
              aria-label="Select tenant workspace"
              size="sm"
              value={resolvedTenantId}
              onValueChange={(value) => {
                dispatch(setActiveTenantId(value || null));
                setLowStockPage(1);
                setPage(1);
              }}
              options={(me?.tenants ?? []).map((t) => ({ value: t.id, label: t.name }))}
              className="w-52"
            />
          ) : null
        }
      />

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <span>Low-Stock Alerts ({lowStockVariants.length})</span>
          </div>

          {lowStockVariants.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              All active SKUs are above their low-stock threshold.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {lowStockVariants.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-xl border-0 bg-muted/45 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">{v.productName}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {v.sku} · Stock {v.stockQuantity} / Threshold {v.lowStockThreshold}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status="LOW_STOCK" />
                    {canAdjustStock ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setStockTarget({
                            productId: v.productId,
                            variantId: v.id,
                            sku: v.sku,
                            productName: v.productName,
                            currentStock: v.stockQuantity,
                          })
                        }
                      >
                        Restock
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
          {lowStockOffset ? (
            <PaginationBar
              standalone
              page={lowStockOffset.page}
              totalPages={lowStockOffset.totalPages}
              total={lowStockOffset.total}
              onPageChange={setLowStockPage}
            />
          ) : null}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-56 max-w-sm">
          <Search
            className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search movement ledger"
            placeholder="Search SKU, product, or reason..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-8"
          />
        </div>

        <SelectField
          aria-label="Filter by movement type"
          value={movementType}
          onValueChange={(value) => {
            setMovementType(value as InventoryMovementType | '');
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Movements' },
            { value: 'ORDER_RESERVE', label: 'Order Reserve' },
            { value: 'ORDER_RELEASE', label: 'Order Release' },
            { value: 'MANUAL_ADJUST', label: 'Manual Adjust' },
            { value: 'CSV_IMPORT', label: 'CSV Import' },
            { value: 'RETURN_RESTOCK', label: 'Return Restock' },
          ]}
          className="w-48"
        />
      </div>

      <DataTable
        data={movements}
        columns={columns}
        getRowKey={(m) => m.id}
        sorting={sorting}
        isLoading={movementsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void movementsQuery.refetch()}
        emptyTitle="No inventory movements recorded yet"
        emptyDescription="Stock adjustments and order reservations appear here immutably."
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

      <StockAdjustModal
        open={Boolean(stockTarget)}
        onOpenChange={(next) => {
          if (!next) setStockTarget(null);
        }}
        tenantId={resolvedTenantId}
        target={stockTarget}
      />
    </div>
  );
}
