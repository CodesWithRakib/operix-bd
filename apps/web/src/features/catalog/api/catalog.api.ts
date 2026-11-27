import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AdjustStockDto,
  CategoriesQueryDto,
  CategoryDto,
  CreateCategoryDto,
  CreateProductDto,
  CsvImportPayloadDto,
  CsvImportResultDto,
  InventoryMovementDto,
  InventoryMovementsQueryDto,
  PaginatedEnvelope,
  ProductDetailDto,
  ProductListDto,
  ProductsQueryDto,
  SuccessEnvelope,
  UpdateProductDto,
  VariantDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';
import { buildOffsetQueryString } from '../../../lib/query-params';

export const catalogApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCategories: builder.query<
      PaginatedEnvelope<CategoryDto>,
      Partial<CategoriesQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => ({
        url: `/catalog/categories${buildOffsetQueryString(params)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Catalog'],
    }),

    createCategory: builder.mutation<
      SuccessEnvelope<CategoryDto>,
      { tenantId?: string; body: CreateCategoryDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/catalog/categories',
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Catalog', 'AuditLogs'],
    }),

    getProducts: builder.query<
      PaginatedEnvelope<ProductListDto>,
      Partial<ProductsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => ({
        url: `/products${buildOffsetQueryString(params)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (res) =>
        res
          ? ['Catalog', ...res.data.map((p) => ({ type: 'Catalog' as const, id: p.id }))]
          : ['Catalog'],
    }),

    getProductDetail: builder.query<
      SuccessEnvelope<ProductDetailDto>,
      { tenantId?: string; productId: string }
    >({
      query: ({ tenantId, productId }) => ({
        url: `/products/${encodeURIComponent(productId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { productId }) => [{ type: 'Catalog', id: productId }],
    }),

    createProduct: builder.mutation<
      SuccessEnvelope<ProductDetailDto>,
      { tenantId?: string; body: CreateProductDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/products',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Catalog', 'Inventory', 'AuditLogs'],
    }),

    updateProduct: builder.mutation<
      SuccessEnvelope<ProductDetailDto>,
      { tenantId?: string; productId: string; body: UpdateProductDto }
    >({
      query: ({ tenantId, productId, body }) => ({
        url: `/products/${encodeURIComponent(productId)}`,
        method: 'PATCH',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Catalog', 'Inventory', 'AuditLogs'],
    }),

    adjustVariantStock: builder.mutation<
      SuccessEnvelope<VariantDto>,
      { tenantId?: string; productId: string; variantId: string; body: AdjustStockDto }
    >({
      query: ({ tenantId, productId, variantId, body }) => ({
        url: `/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}/adjust-stock`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Catalog', 'Inventory', 'AuditLogs'],
    }),

    importProductsCsv: builder.mutation<
      SuccessEnvelope<CsvImportResultDto>,
      { tenantId?: string; body: CsvImportPayloadDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/products/import',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Catalog', 'Inventory', 'AuditLogs'],
    }),

    getInventoryMovements: builder.query<
      PaginatedEnvelope<InventoryMovementDto>,
      Partial<InventoryMovementsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => ({
        url: `/inventory/movements${buildOffsetQueryString(params)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Inventory'],
    }),
  }),
});

export const {
  useGetCategoriesQuery,
  useCreateCategoryMutation,
  useGetProductsQuery,
  useGetProductDetailQuery,
  useCreateProductMutation,
  useUpdateProductMutation,
  useAdjustVariantStockMutation,
  useImportProductsCsvMutation,
  useGetInventoryMovementsQuery,
} = catalogApi;
