import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AdjustmentDto,
  ClientProfitabilityDto,
  CreateAdjustmentDto,
  CreateExpenseDto,
  CreateInvoiceDto,
  CreateVendorDto,
  ExpenseActionDto,
  ExpenseCategoryDto,
  ExpenseDto,
  ExpensesQueryDto,
  FinanceApproverDto,
  FinanceOverviewDto,
  InitiatePaymentDto,
  InvoiceDto,
  InvoicesQueryDto,
  PaginatedEnvelope,
  PaymentDto,
  PaymentsQueryDto,
  PayrollActionDto,
  PayrollQueryDto,
  PresignAttachmentDto,
  PresignAttachmentResponseDto,
  ReconcileManualPaymentDto,
  SalaryRecordDto,
  SuccessEnvelope,
  UpsertSalaryRecordDto,
  VendorDto,
  VerifyPaymentRedirectDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

function buildHeaders(tenantId?: string, extra?: Record<string, string>) {
  const h: Record<string, string> = { ...(extra ?? {}) };
  if (tenantId) h[HEADER_TENANT_ID] = tenantId;
  return Object.keys(h).length > 0 ? h : undefined;
}

export const financeApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getFinanceOverview: builder.query<SuccessEnvelope<FinanceOverviewDto>, void>({
      query: () => '/finance/overview',
      providesTags: ['FinanceOverview', 'Invoices', 'Payments', 'Expenses', 'Payroll'],
    }),

    getFinanceProfitability: builder.query<
      SuccessEnvelope<ClientProfitabilityDto[]>,
      { tenantId?: string }
    >({
      query: ({ tenantId }) =>
        tenantId ? `/finance/profitability?tenantId=${encodeURIComponent(tenantId)}` : '/finance/profitability',
      providesTags: ['FinanceProfitability', 'Invoices', 'Expenses', 'Payroll'],
    }),

    runBillingCycle: builder.mutation<
      SuccessEnvelope<{
        generatedInvoices: number;
        markedOverdueInvoices: number;
        movedToGraceSubscriptions: number;
        suspendedSubscriptions: number;
      }>,
      void
    >({
      query: () => ({ url: '/finance/billing/run-cycle', method: 'POST' }),
      invalidatesTags: ['Invoices', 'Subscriptions', 'FinanceOverview', 'FinanceProfitability'],
    }),

    getInvoices: builder.query<
      PaginatedEnvelope<InvoiceDto>,
      Partial<InvoicesQueryDto> & { activeTenantHeader?: string }
    >({
      query: ({ activeTenantHeader, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.tenantId) qs.set('tenantId', params.tenantId);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return {
          url: `/invoices${q ? `?${q}` : ''}`,
          headers: buildHeaders(activeTenantHeader),
        };
      },
      providesTags: ['Invoices'],
    }),

    getInvoiceApprovers: builder.query<SuccessEnvelope<FinanceApproverDto[]>, void>({
      query: () => '/invoices/approvers',
    }),

    createInvoice: builder.mutation<SuccessEnvelope<InvoiceDto>, CreateInvoiceDto>({
      query: (body) => ({
        url: '/invoices',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Invoices', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    issueInvoice: builder.mutation<SuccessEnvelope<InvoiceDto>, { invoiceId: string }>({
      query: ({ invoiceId }) => ({
        url: `/invoices/${encodeURIComponent(invoiceId)}/issue`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body: {},
      }),
      invalidatesTags: ['Invoices', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    createAdjustment: builder.mutation<
      SuccessEnvelope<AdjustmentDto>,
      { invoiceId: string; body: CreateAdjustmentDto }
    >({
      query: ({ invoiceId, body }) => ({
        url: `/invoices/${encodeURIComponent(invoiceId)}/adjustments`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Invoices', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    initiateInvoicePayment: builder.mutation<
      SuccessEnvelope<{
        paymentId: string;
        provider: string;
        providerReference: string;
        gatewayUrl: string;
        simulated: boolean;
      }>,
      { invoiceId: string; tenantId?: string; body: InitiatePaymentDto }
    >({
      query: ({ invoiceId, tenantId, body }) => ({
        url: `/invoices/${encodeURIComponent(invoiceId)}/pay`,
        method: 'POST',
        headers: buildHeaders(tenantId, { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() }),
        body,
      }),
      invalidatesTags: ['Payments', 'Invoices', 'AuditLogs'],
    }),

    verifyRedirectPayment: builder.mutation<
      SuccessEnvelope<{
        received: boolean;
        idempotent: boolean;
        paymentId: string;
        status: string;
        invoiceStatus: string;
      }>,
      { tenantId?: string; body: VerifyPaymentRedirectDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/payments/verify',
        method: 'POST',
        headers: buildHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['Payments', 'Invoices', 'Subscriptions', 'FinanceOverview', 'AuditLogs'],
    }),

    getPayments: builder.query<
      PaginatedEnvelope<PaymentDto>,
      Partial<PaymentsQueryDto> & { activeTenantHeader?: string }
    >({
      query: ({ activeTenantHeader, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.tenantId) qs.set('tenantId', params.tenantId);
        if (params.invoiceId) qs.set('invoiceId', params.invoiceId);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return {
          url: `/payments${q ? `?${q}` : ''}`,
          headers: buildHeaders(activeTenantHeader),
        };
      },
      providesTags: ['Payments'],
    }),

    reconcileManualPayment: builder.mutation<SuccessEnvelope<PaymentDto>, ReconcileManualPaymentDto>({
      query: (body) => ({
        url: '/payments/reconcile',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Payments', 'Invoices', 'Subscriptions', 'FinanceOverview', 'AuditLogs'],
    }),

    presignPaymentProof: builder.mutation<
      SuccessEnvelope<PresignAttachmentResponseDto>,
      { tenantId: string; body: PresignAttachmentDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/payments/proof-presign',
        method: 'POST',
        headers: buildHeaders(tenantId),
        body,
      }),
    }),

    getExpenseCategories: builder.query<SuccessEnvelope<ExpenseCategoryDto[]>, void>({
      query: () => '/expenses/categories',
      providesTags: ['Expenses'],
    }),

    getVendors: builder.query<SuccessEnvelope<VendorDto[]>, void>({
      query: () => '/expenses/vendors',
      providesTags: ['Expenses'],
    }),

    createVendor: builder.mutation<SuccessEnvelope<VendorDto>, CreateVendorDto>({
      query: (body) => ({ url: '/expenses/vendors', method: 'POST', body }),
      invalidatesTags: ['Expenses', 'AuditLogs'],
    }),

    getExpenses: builder.query<PaginatedEnvelope<ExpenseDto>, Partial<ExpensesQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.categoryId) qs.set('categoryId', params.categoryId);
        if (params.allocatedTenantId) qs.set('allocatedTenantId', params.allocatedTenantId);
        const q = qs.toString();
        return `/expenses${q ? `?${q}` : ''}`;
      },
      providesTags: ['Expenses'],
    }),

    createExpense: builder.mutation<SuccessEnvelope<ExpenseDto>, CreateExpenseDto>({
      query: (body) => ({
        url: '/expenses',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Expenses', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    actOnExpense: builder.mutation<
      SuccessEnvelope<ExpenseDto>,
      { expenseId: string; body: ExpenseActionDto }
    >({
      query: ({ expenseId, body }) => ({
        url: `/expenses/${encodeURIComponent(expenseId)}/approve`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Expenses', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    getPayroll: builder.query<PaginatedEnvelope<SalaryRecordDto>, Partial<PayrollQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.periodMonth) qs.set('periodMonth', params.periodMonth);
        if (params.status) qs.set('status', params.status);
        if (params.employeeId) qs.set('employeeId', params.employeeId);
        const q = qs.toString();
        return `/payroll${q ? `?${q}` : ''}`;
      },
      providesTags: ['Payroll'],
    }),

    upsertSalaryRecord: builder.mutation<SuccessEnvelope<SalaryRecordDto>, UpsertSalaryRecordDto>({
      query: (body) => ({
        url: '/payroll',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Payroll', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),

    actOnSalaryRecord: builder.mutation<
      SuccessEnvelope<SalaryRecordDto>,
      { salaryRecordId: string; body: PayrollActionDto }
    >({
      query: ({ salaryRecordId, body }) => ({
        url: `/payroll/${encodeURIComponent(salaryRecordId)}/approve`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Payroll', 'FinanceOverview', 'FinanceProfitability', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetFinanceOverviewQuery,
  useGetFinanceProfitabilityQuery,
  useRunBillingCycleMutation,
  useGetInvoicesQuery,
  useGetInvoiceApproversQuery,
  useCreateInvoiceMutation,
  useIssueInvoiceMutation,
  useCreateAdjustmentMutation,
  useInitiateInvoicePaymentMutation,
  useVerifyRedirectPaymentMutation,
  useGetPaymentsQuery,
  useReconcileManualPaymentMutation,
  usePresignPaymentProofMutation,
  useGetExpenseCategoriesQuery,
  useGetVendorsQuery,
  useCreateVendorMutation,
  useGetExpensesQuery,
  useCreateExpenseMutation,
  useActOnExpenseMutation,
  useGetPayrollQuery,
  useUpsertSalaryRecordMutation,
  useActOnSalaryRecordMutation,
} = financeApi;
