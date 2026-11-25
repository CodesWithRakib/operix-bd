import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import type {
  CampaignMetricsDto,
  CampaignsQueryDto,
  CampaignSummaryReportDto,
  CreateCampaignDto,
  CreateReferralDto,
  PaginatedEnvelope,
  ReferralDto,
  ReferralsQueryDto,
  SuccessEnvelope,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const marketingApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCampaigns: builder.query<SuccessEnvelope<CampaignSummaryReportDto>, Partial<CampaignsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.status) qs.set('status', params.status);
        if (params.limit) qs.set('limit', String(params.limit));
        const queryString = qs.toString();
        return `/marketing/campaigns${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Campaigns'],
    }),
    createCampaign: builder.mutation<
      SuccessEnvelope<CampaignMetricsDto>,
      { body: CreateCampaignDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/marketing/campaigns',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Campaigns', 'AuditLogs'],
    }),
    linkLeadToCampaign: builder.mutation<
      SuccessEnvelope<{ linked: boolean }>,
      { campaignId: string; leadId: string }
    >({
      query: ({ campaignId, leadId }) => ({
        url: `/marketing/campaigns/${encodeURIComponent(campaignId)}/leads/${encodeURIComponent(leadId)}`,
        method: 'POST',
      }),
      invalidatesTags: ['Campaigns', 'AuditLogs'],
    }),
    getReferrals: builder.query<PaginatedEnvelope<ReferralDto>, Partial<ReferralsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.rewardStatus) qs.set('rewardStatus', params.rewardStatus);
        const queryString = qs.toString();
        return `/marketing/referrals${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Referrals'],
    }),
    createReferral: builder.mutation<
      SuccessEnvelope<ReferralDto>,
      { body: CreateReferralDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/marketing/referrals',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Referrals', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetCampaignsQuery,
  useCreateCampaignMutation,
  useLinkLeadToCampaignMutation,
  useGetReferralsQuery,
  useCreateReferralMutation,
} = marketingApi;
