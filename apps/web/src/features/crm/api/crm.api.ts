import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import type {
  ArchiveLeadDto,
  AssignLeadDto,
  ContractDto,
  ContractsQueryDto,
  ConvertLeadDto,
  ConvertLeadResultDto,
  CreateContractDto,
  CreateLeadActivityDto,
  CreateLeadDto,
  CreateProposalDto,
  LeadActivityDto,
  LeadDetailDto,
  LeadDto,
  LeadQueryDto,
  LeadSourceDto,
  PaginatedEnvelope,
  ProposalDto,
  ProposalsQueryDto,
  SuccessEnvelope,
  UpdateLeadDto,
  UpdateProposalDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const crmApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getLeadSources: builder.query<SuccessEnvelope<LeadSourceDto[]>, void>({
      query: () => '/crm/lead-sources',
      providesTags: ['LeadSources'],
    }),
    getLeads: builder.query<PaginatedEnvelope<LeadDto>, Partial<LeadQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.stage) qs.set('stage', params.stage);
        if (params.sourceId) qs.set('sourceId', params.sourceId);
        if (params.assignedTo) qs.set('assignedTo', params.assignedTo);
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return `/crm/leads${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: (result) =>
        result
          ? [
              'Leads',
              ...result.data.map((lead) => ({ type: 'Leads' as const, id: lead.id })),
            ]
          : ['Leads'],
    }),
    getLeadDetail: builder.query<SuccessEnvelope<LeadDetailDto>, string>({
      query: (leadId) => `/crm/leads/${encodeURIComponent(leadId)}`,
      providesTags: (_result, _error, leadId) => [{ type: 'Leads', id: leadId }],
    }),
    createLead: builder.mutation<
      SuccessEnvelope<LeadDto>,
      { body: CreateLeadDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/crm/leads',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Leads', 'AuditLogs'],
    }),
    updateLead: builder.mutation<
      SuccessEnvelope<LeadDetailDto>,
      { leadId: string; body: UpdateLeadDto }
    >({
      query: ({ leadId, body }) => ({
        url: `/crm/leads/${encodeURIComponent(leadId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_res, _err, { leadId }) => ['Leads', { type: 'Leads', id: leadId }, 'AuditLogs'],
    }),
    assignLead: builder.mutation<
      SuccessEnvelope<LeadDto>,
      { leadId: string; body: AssignLeadDto }
    >({
      query: ({ leadId, body }) => ({
        url: `/crm/leads/${encodeURIComponent(leadId)}/assign`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { leadId }) => ['Leads', { type: 'Leads', id: leadId }, 'AuditLogs'],
    }),
    createLeadActivity: builder.mutation<
      SuccessEnvelope<LeadActivityDto>,
      { leadId: string; body: CreateLeadActivityDto }
    >({
      query: ({ leadId, body }) => ({
        url: `/crm/leads/${encodeURIComponent(leadId)}/activities`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { leadId }) => [{ type: 'Leads', id: leadId }, 'AuditLogs'],
    }),
    convertLead: builder.mutation<
      SuccessEnvelope<ConvertLeadResultDto>,
      { leadId: string; body: ConvertLeadDto; idempotencyKey: string }
    >({
      query: ({ leadId, body, idempotencyKey }) => ({
        url: `/crm/leads/${encodeURIComponent(leadId)}/convert`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey },
        body,
      }),
      invalidatesTags: (_res, _err, { leadId }) => [
        'Leads',
        { type: 'Leads', id: leadId },
        'Clients',
        'Subscriptions',
        'Me',
        'AuditLogs',
      ],
    }),
    archiveLead: builder.mutation<
      SuccessEnvelope<{ archived: boolean }>,
      { leadId: string; body: ArchiveLeadDto }
    >({
      query: ({ leadId, body }) => ({
        url: `/crm/leads/${encodeURIComponent(leadId)}`,
        method: 'DELETE',
        body,
      }),
      invalidatesTags: ['Leads', 'AuditLogs'],
    }),
    getProposals: builder.query<PaginatedEnvelope<ProposalDto>, Partial<ProposalsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.leadId) qs.set('leadId', params.leadId);
        if (params.status) qs.set('status', params.status);
        const queryString = qs.toString();
        return `/crm/proposals${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Proposals'],
    }),
    createProposal: builder.mutation<
      SuccessEnvelope<ProposalDto>,
      { body: CreateProposalDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/crm/proposals',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: (_res, _err, { body }) => [
        'Proposals',
        { type: 'Leads', id: body.leadId },
        'AuditLogs',
      ],
    }),
    updateProposalStatus: builder.mutation<
      SuccessEnvelope<ProposalDto>,
      { proposalId: string; body: UpdateProposalDto }
    >({
      query: ({ proposalId, body }) => ({
        url: `/crm/proposals/${encodeURIComponent(proposalId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Proposals', 'Leads', 'AuditLogs'],
    }),
    getContracts: builder.query<PaginatedEnvelope<ContractDto>, Partial<ContractsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.leadId) qs.set('leadId', params.leadId);
        if (params.status) qs.set('status', params.status);
        const queryString = qs.toString();
        return `/crm/contracts${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Contracts'],
    }),
    createContract: builder.mutation<
      SuccessEnvelope<ContractDto>,
      { body: CreateContractDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/crm/contracts',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: (_res, _err, { body }) => [
        'Contracts',
        { type: 'Leads', id: body.leadId },
        'AuditLogs',
      ],
    }),
  }),
});

export const {
  useGetLeadSourcesQuery,
  useGetLeadsQuery,
  useGetLeadDetailQuery,
  useCreateLeadMutation,
  useUpdateLeadMutation,
  useAssignLeadMutation,
  useCreateLeadActivityMutation,
  useConvertLeadMutation,
  useArchiveLeadMutation,
  useGetProposalsQuery,
  useCreateProposalMutation,
  useUpdateProposalStatusMutation,
  useGetContractsQuery,
  useCreateContractMutation,
} = crmApi;
