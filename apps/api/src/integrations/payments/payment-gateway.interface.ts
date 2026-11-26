import type { PaymentStatus } from '@operix/contracts';

export type OnlinePaymentProvider = 'SSLCOMMERZ' | 'BKASH' | 'NAGAD';

export type PaymentHttpFetch = (
  url: string,
  init: RequestInit & { timeoutMs?: number },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export const defaultPaymentHttpFetch: PaymentHttpFetch = async (url, init) => {
  const timeoutMs = init.timeoutMs ?? 10_000;
  const { timeoutMs: _omitted, ...rest } = init;
  void _omitted;
  return fetch(url, {
    ...rest,
    signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
  });
};

export interface InitiateGatewaySessionInput {
  invoiceId: string;
  invoiceNumber: string;
  tenantId: string;
  tenantName: string;
  amountMinor: number;
  currency: string;
  tranId: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface InitiateGatewaySessionResult {
  provider: OnlinePaymentProvider;
  providerReference: string;
  gatewayUrl: string;
  sessionKey: string | null;
  simulated: boolean;
  rawResponse: Record<string, unknown>;
}

export interface ValidateGatewayTransactionInput {
  valId: string;
  tranId: string;
  expectedAmountMinor: number;
  expectedCurrency: string;
  ipnPayload?: Record<string, unknown>;
}

export interface ValidateGatewayTransactionResult {
  outcome: 'VALIDATED' | 'FAILED' | 'MISMATCH' | 'UNKNOWN';
  paymentStatus: Extract<PaymentStatus, 'VALIDATED' | 'FAILED' | 'UNKNOWN'>;
  providerReference: string;
  valId: string | null;
  paidAmountMinor: number | null;
  currency: string | null;
  mismatchReason?: string;
  rawResponse: Record<string, unknown>;
}

export interface PaymentGatewayAdapter {
  readonly provider: OnlinePaymentProvider;
  initSession(input: InitiateGatewaySessionInput): Promise<InitiateGatewaySessionResult>;
  validateTransaction(
    input: ValidateGatewayTransactionInput,
  ): Promise<ValidateGatewayTransactionResult>;
}
