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

export const catalogApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCategories: builder.query<
      PaginatedEnvelope<CategoryDto>,
      Partial<CategoriesQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return {
          url: `/catalog/categories${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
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
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.categoryId) qs.set('categoryId', params.categoryId);
        if (params.isActive !== undefined) qs.set('isActive', String(params.isActive));
        if (params.lowStockOnly !== undefined) qs.set('lowStockOnly', String(params.lowStockOnly));
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return {
          url: `/products${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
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
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.variantId) qs.set('variantId', params.variantId);
        if (params.movementType) qs.set('movementType', params.movementType);
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return {
          url: `/inventory/movements${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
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
