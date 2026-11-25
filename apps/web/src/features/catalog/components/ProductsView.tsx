'use client';

import { useState } from 'react';
import { Download, Edit3, PackagePlus, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { HEADER_TENANT_ID } from '@operix/config';
import {
  formatBdtMinor,
  type PermissionKey,
  type ProductListDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  DataTable,
  Input,
  NativeSelect,
  PageHeader,
  PermissionGate,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useGetCategoriesQuery,
  useGetProductsQuery,
  useImportProductsCsvMutation,
} from '../api/catalog.api';
import { CsvImportModal } from './CsvImportModal';
import { ProductFormDrawer } from './ProductFormDrawer';
import { StockAdjustModal } from './StockAdjustModal';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const PRODUCT_CSV_TEMPLATE = [
  'product_name,category_name,sku,variant_name,selling_price_bdt,cost_price_bdt,stock_quantity,low_stock_threshold',
  'Tangail Cotton Saree,Jamdani & Sarees,TNG-CTN-01,Sky Blue,1450.00,920.00,15,5',
].join('\n');

export interface ProductStockTarget {
  productId: string;
  variantId: string;
  sku: string;
  productName: string;
  currentStock: number;
}

export function buildProductColumns(params: {
  canReadCost: boolean;
  canAdjustStock: boolean;
  canManage: boolean;
  onAdjustStock: (target: ProductStockTarget) => void;
  onEditProduct: (product: ProductListDto) => void;
}): DataTableColumn<ProductListDto>[] {
  const { canReadCost, canAdjustStock, canManage, onAdjustStock, onEditProduct } = params;
  return [
    {
      key: 'name',
      header: 'Product & SKUs',
      render: (p) => (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{p.name}</span>
            {p.categoryName ? <Badge tone="neutral">{p.categoryName}</Badge> : null}
            {!p.isActive ? <Badge tone="neutral">Inactive</Badge> : null}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
            {p.variants.map((v) => (
              <span
                key={v.id}
                className="inline-flex items-center gap-1 rounded border border-border/50 bg-muted/30 px-1.5 py-0.5 font-mono"
              >
                {v.sku} ({v.variantName})
              </span>
            ))}
          </div>
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Selling Price',
      render: (p) => (
        <div className="space-y-0.5 text-xs">
          {p.variants.map((v) => (
            <div key={v.id}>{formatBdtMinor(v.sellingPriceMinor, 'en')}</div>
          ))}
        </div>
      ),
    },
    ...(canReadCost
      ? [
          {
            key: 'cost',
            header: 'Cost Price',
            render: (p: ProductListDto) => (
              <div className="space-y-0.5 text-xs text-muted-foreground">
                {p.variants.map((v) => (
                  <div key={v.id}>
                    {v.costPriceMinor !== null && v.costPriceMinor !== undefined
                      ? formatBdtMinor(v.costPriceMinor, 'en')
                      : '—'}
                  </div>
                ))}
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'stock',
      header: 'Stock & Threshold',
      render: (p) => (
        <div className="space-y-1">
          {p.variants.map((v) => (
            <div key={v.id} className="flex items-center gap-2 text-xs">
              <span className="font-mono font-medium">{v.stockQuantity}</span>
              {v.isLowStock ? <StatusBadge status="LOW_STOCK" /> : null}
              {canAdjustStock ? (
                <button
                  type="button"
                  onClick={() =>
                    onAdjustStock({
                      productId: p.id,
                      variantId: v.id,
                      sku: v.sku,
                      productName: p.name,
                      currentStock: v.stockQuantity,
                    })
                  }
                  className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                >
                  Adjust
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (p) =>
        canManage ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => onEditProduct(p)}>
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit</span>
          </Button>
        ) : null,
    },
  ];
}

export function ProductsView({ mode }: { mode: 'staff' | 'portal' }) {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;

  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('catalog.products.manage');
  const canReadCost = permSet.has('catalog.products.cost_read');
  const canAdjustStock = permSet.has('catalog.inventory.adjust');

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductListDto | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [stockTarget, setStockTarget] = useState<ProductStockTarget | null>(null);

  const categoriesQuery = useGetCategoriesQuery(
    { tenantId: resolvedTenantId, page: 1, limit: 100 },
    { skip: !resolvedTenantId },
  );
  const productsQuery = useGetProductsQuery(
    {
      tenantId: resolvedTenantId,
      page,
      limit: 20,
      categoryId: categoryFilter || undefined,
      lowStockOnly: lowStockOnly || undefined,
      search: search.trim() || undefined,
    },
    { skip: !resolvedTenantId },
  );
  const [importProductsCsv, importState] = useImportProductsCsvMutation();

  const items = productsQuery.data?.data ?? [];
  const pagination = productsQuery.data?.meta.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;
  const parsedErr = parseRtkError(productsQuery.error);

  async function handleExportCsv() {
    if (!resolvedTenantId) return;
    const res = await fetch(`${API_BASE_URL}/products/export`, {
      credentials: 'include',
      headers: { [HEADER_TENANT_ID]: resolvedTenantId },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'operix-products.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const columns = buildProductColumns({
    canReadCost,
    canAdjustStock,
    canManage,
    onAdjustStock: setStockTarget,
    onEditProduct: (p) => {
      setEditingProduct(p);
      setDrawerOpen(true);
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={mode === 'portal' ? 'Seller Catalogue & SKUs' : 'Product Catalogue & SKUs'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'staff' && (me?.tenants.length ?? 0) > 0 ? (
              <NativeSelect
                aria-label="Filter catalog tenant"
                value={resolvedTenantId}
                onChange={(e) => {
                  dispatch(setActiveTenantId(e.target.value || null));
                  setPage(1);
                }}
                className="w-48"
              >
                {me?.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}

            <Button type="button" size="sm" variant="outline" onClick={() => void handleExportCsv()}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>

            <PermissionGate allowed={canManage && Boolean(resolvedTenantId)}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import CSV</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingProduct(null);
                  setDrawerOpen(true);
                }}
              >
                <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Product</span>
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
            aria-label="Search products by name or SKU"
            placeholder="Search product name or SKU..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-8"
          />
        </div>

        <NativeSelect
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="w-48"
        >
          <option value="">All Categories</option>
          {(categoriesQuery.data?.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>

        <Button
          type="button"
          size="sm"
          variant={lowStockOnly ? 'default' : 'outline'}
          onClick={() => {
            setLowStockOnly((v) => !v);
            setPage(1);
          }}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Low Stock Only</span>
        </Button>
      </div>

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(p) => p.id}
        isLoading={productsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void productsQuery.refetch()}
        emptyTitle="No products in catalog"
        emptyDescription="Create your first product or import SKUs via CSV."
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

      <ProductFormDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        tenantId={resolvedTenantId}
        categories={categoriesQuery.data?.data ?? []}
        canReadCost={canReadCost}
        editingProduct={editingProduct}
      />

      <CsvImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        title="Bulk Import Products CSV"
        description="Upload or paste product variants; invalid rows are isolated into a downloadable error CSV without corrupting valid SKUs."
        sampleTemplate={PRODUCT_CSV_TEMPLATE}
        isSubmitting={importState.isLoading}
        onSubmitCsv={async ({ csvContent, mode: importMode }) => {
          const res = await importProductsCsv({
            tenantId: resolvedTenantId,
            body: { csvContent, mode: importMode },
          }).unwrap();
          return res.data;
        }}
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
