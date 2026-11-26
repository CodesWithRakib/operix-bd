import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AcknowledgeArticleDto,
  CreateKnowledgeCategoryDto,
  KnowledgeAckReportRowDto,
  KnowledgeArticleDetailDto,
  KnowledgeArticleDto,
  KnowledgeArticlesQueryDto,
  KnowledgeCategoryDto,
  PaginatedEnvelope,
  SaveKnowledgeArticleDto,
  SuccessEnvelope,
  UpdateKnowledgeArticleDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const knowledgeApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getKnowledgeCategories: builder.query<
      SuccessEnvelope<KnowledgeCategoryDto[]>,
      { tenantId?: string } | void
    >({
      query: (arg) => ({
        url: '/knowledge/categories',
        ...(arg?.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Knowledge'],
    }),

    createKnowledgeCategory: builder.mutation<
      SuccessEnvelope<KnowledgeCategoryDto>,
      { tenantId?: string; body: CreateKnowledgeCategoryDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/knowledge/categories',
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Knowledge'],
    }),

    getKnowledgeArticles: builder.query<
      PaginatedEnvelope<KnowledgeArticleDto>,
      Partial<KnowledgeArticlesQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.search?.trim()) qs.set('search', params.search.trim());
        if (params.categoryId) qs.set('categoryId', params.categoryId);
        if (params.visibility) qs.set('visibility', params.visibility);
        if (params.status) qs.set('status', params.status);
        if (params.includeRetired) qs.set('includeRetired', 'true');
        if (params.overdueOnly) qs.set('overdueOnly', 'true');
        const q = qs.toString();
        return {
          url: `/knowledge/articles${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Knowledge'],
    }),

    getKnowledgeArticleDetail: builder.query<
      SuccessEnvelope<KnowledgeArticleDetailDto>,
      { articleId: string; tenantId?: string }
    >({
      query: ({ articleId, tenantId }) => ({
        url: `/knowledge/articles/${encodeURIComponent(articleId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { articleId }) => [{ type: 'Knowledge', id: articleId }],
    }),

    createKnowledgeArticle: builder.mutation<
      SuccessEnvelope<KnowledgeArticleDetailDto>,
      { tenantId?: string; body: SaveKnowledgeArticleDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/knowledge/articles',
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Knowledge'],
    }),

    updateKnowledgeArticle: builder.mutation<
      SuccessEnvelope<KnowledgeArticleDetailDto>,
      { articleId: string; tenantId?: string; body: UpdateKnowledgeArticleDto }
    >({
      query: ({ articleId, tenantId, body }) => ({
        url: `/knowledge/articles/${encodeURIComponent(articleId)}`,
        method: 'PATCH',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { articleId }) => [
        'Knowledge',
        { type: 'Knowledge', id: articleId },
      ],
    }),

    retireKnowledgeArticle: builder.mutation<
      SuccessEnvelope<KnowledgeArticleDetailDto>,
      { articleId: string; tenantId?: string }
    >({
      query: ({ articleId, tenantId }) => ({
        url: `/knowledge/articles/${encodeURIComponent(articleId)}/retire`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { articleId }) => [
        'Knowledge',
        { type: 'Knowledge', id: articleId },
      ],
    }),

    acknowledgeArticle: builder.mutation<
      SuccessEnvelope<{
        acknowledged: boolean;
        articleId: string;
        versionId: string;
        acknowledgedAt: string;
      }>,
      { articleId: string; tenantId?: string; body: AcknowledgeArticleDto }
    >({
      query: ({ articleId, tenantId, body }) => ({
        url: `/knowledge/articles/${encodeURIComponent(articleId)}/acknowledge`,
        method: 'POST',
        body,
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
      }),
      invalidatesTags: (_res, _err, { articleId }) => [
        'Knowledge',
        { type: 'Knowledge', id: articleId },
      ],
    }),

    getKnowledgeAckSummary: builder.query<
      SuccessEnvelope<KnowledgeAckReportRowDto[]>,
      { tenantId?: string } | void
    >({
      query: (arg) => ({
        url: '/knowledge/acknowledgments/summary',
        ...(arg?.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Knowledge'],
    }),
  }),
});

export const {
  useGetKnowledgeCategoriesQuery,
  useCreateKnowledgeCategoryMutation,
  useGetKnowledgeArticlesQuery,
  useGetKnowledgeArticleDetailQuery,
  useCreateKnowledgeArticleMutation,
  useUpdateKnowledgeArticleMutation,
  useRetireKnowledgeArticleMutation,
  useAcknowledgeArticleMutation,
  useGetKnowledgeAckSummaryQuery,
} = knowledgeApi;
