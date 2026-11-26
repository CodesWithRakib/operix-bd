import { Inject, Injectable, Optional } from '@nestjs/common';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  defaultPaymentHttpFetch,
  type InitiateGatewaySessionInput,
  type InitiateGatewaySessionResult,
  type PaymentGatewayAdapter,
  type PaymentHttpFetch,
  type ValidateGatewayTransactionInput,
  type ValidateGatewayTransactionResult,
} from './payment-gateway.interface.js';

export interface SslcommerzAdapterOptions {
  baseUrl?: string;
  storeId?: string;
  storePasswd?: string;
  nodeEnv?: string;
  httpFetch?: PaymentHttpFetch;
}

const DEFAULT_SANDBOX_BASE_URL = 'https://sandbox.sslcommerz.com';

@Injectable()
export class SslcommerzAdapter implements PaymentGatewayAdapter {
  readonly provider = 'SSLCOMMERZ' as const;
  private customHttpFetch?: PaymentHttpFetch;
  private overrideConfig?: Partial<SslcommerzAdapterOptions>;

  constructor(
    @Optional() @Inject(ApiEnvService) private readonly envService?: ApiEnvService,
  ) {}

  configureOverrides(opts: SslcommerzAdapterOptions): void {
    this.customHttpFetch = opts.httpFetch;
    this.overrideConfig = {
      baseUrl: opts.baseUrl,
      storeId: opts.storeId,
      storePasswd: opts.storePasswd,
      nodeEnv: opts.nodeEnv,
    };
  }

  private getConfig(): Required<Pick<SslcommerzAdapterOptions, 'baseUrl' | 'nodeEnv'>> & {
    storeId: string | undefined;
    storePasswd: string | undefined;
    httpFetch: PaymentHttpFetch;
  } {
    const env = this.envService?.env;
    return {
      baseUrl: (this.overrideConfig?.baseUrl ?? env?.SSLCOMMERZ_BASE_URL ?? DEFAULT_SANDBOX_BASE_URL).replace(
        /\/+$/,
        '',
      ),
      storeId: this.overrideConfig?.storeId ?? env?.SSLCOMMERZ_STORE_ID,
      storePasswd: this.overrideConfig?.storePasswd ?? env?.SSLCOMMERZ_STORE_PASSWD,
      nodeEnv: this.overrideConfig?.nodeEnv ?? env?.NODE_ENV ?? 'development',
      httpFetch: this.customHttpFetch ?? defaultPaymentHttpFetch,
    };
  }

  async initSession(input: InitiateGatewaySessionInput): Promise<InitiateGatewaySessionResult> {
    const cfg = this.getConfig();
    const hasCreds = Boolean(cfg.storeId && cfg.storePasswd);
    const hasCustomEndpoint = cfg.baseUrl !== DEFAULT_SANDBOX_BASE_URL;

    if (!hasCreds && !hasCustomEndpoint) {
      if (cfg.nodeEnv === 'production' || cfg.nodeEnv === 'staging') {
        throw new DomainException(
          'VALIDATION_ERROR',
          'SSLCommerz credentials are not configured; use Manual Bank/MFS reconciliation until configured.',
        );
      }

      const simValId = `SIM-VAL-${input.tranId}`;
      const sep = input.successUrl.includes('?') ? '&' : '?';
      return {
        provider: 'SSLCOMMERZ',
        providerReference: input.tranId,
        gatewayUrl: `${input.successUrl}${sep}tran_id=${encodeURIComponent(input.tranId)}&val_id=${encodeURIComponent(simValId)}&simulated=1`,
        sessionKey: `sim-${input.tranId}`,
        simulated: true,
        rawResponse: {
          mode: 'DEV_SANDBOX_SIMULATION',
          status: 'SUCCESS',
          tran_id: input.tranId,
          val_id: simValId,
        },
      };
    }

    const params = new URLSearchParams({
      store_id: cfg.storeId ?? 'operix_sandbox',
      store_passwd: cfg.storePasswd ?? 'operix_sandbox_pass',
      total_amount: (input.amountMinor / 100).toFixed(2),
      currency: input.currency,
      tran_id: input.tranId,
      success_url: input.successUrl,
      fail_url: input.failUrl,
      cancel_url: input.cancelUrl,
      ipn_url: input.ipnUrl,
      cus_name: input.customerName,
      cus_email: input.customerEmail,
      cus_add1: 'Dhaka, Bangladesh',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: input.customerPhone,
      shipping_method: 'NO',
      product_name: `Operix SaaS Invoice ${input.invoiceNumber}`,
      product_category: 'SaaS Operations',
      product_profile: 'non-physical-goods',
    });

    let response: Awaited<ReturnType<PaymentHttpFetch>>;
    try {
      response = await cfg.httpFetch(`${cfg.baseUrl}/gwprocess/v4/api.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        timeoutMs: 10_000,
      });
    } catch (err) {
      throw new DomainException(
        'PROVIDER_OUTCOME_UNKNOWN',
        `SSLCommerz session initiation failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new DomainException(
        'PROVIDER_OUTCOME_UNKNOWN',
        `SSLCommerz returned non-JSON session response (HTTP ${response.status}).`,
      );
    }

    const gatewayUrl =
      typeof parsed.GatewayPageURL === 'string' && parsed.GatewayPageURL.length > 0
        ? parsed.GatewayPageURL
        : null;
    if (!response.ok || String(parsed.status ?? '').toUpperCase() !== 'SUCCESS' || !gatewayUrl) {
      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        typeof parsed.failedreason === 'string'
          ? parsed.failedreason
          : 'SSLCommerz rejected gateway session request.',
      );
    }

    return {
      provider: 'SSLCOMMERZ',
      providerReference: input.tranId,
      gatewayUrl,
      sessionKey: typeof parsed.sessionkey === 'string' ? parsed.sessionkey : null,
      simulated: false,
      rawResponse: parsed,
    };
  }

  async validateTransaction(
    input: ValidateGatewayTransactionInput,
  ): Promise<ValidateGatewayTransactionResult> {
    const cfg = this.getConfig();
    const hasCreds = Boolean(cfg.storeId && cfg.storePasswd);
    const hasCustomEndpoint = cfg.baseUrl !== DEFAULT_SANDBOX_BASE_URL;

    if (!input.valId || input.valId.trim().length === 0) {
      return {
        outcome: 'MISMATCH',
        paymentStatus: 'FAILED',
        providerReference: input.tranId,
        valId: null,
        paidAmountMinor: null,
        currency: null,
        mismatchReason: 'Missing val_id for server-to-server SSLCommerz Order Validation.',
        rawResponse: input.ipnPayload ?? {},
      };
    }

    if (!hasCreds && !hasCustomEndpoint && cfg.nodeEnv !== 'production' && input.valId.startsWith('SIM-VAL-')) {
      const ipnAmountRaw = input.ipnPayload?.amount;
      const ipnAmountMinor =
        ipnAmountRaw !== undefined && ipnAmountRaw !== null && Number.isFinite(Number(ipnAmountRaw))
          ? Math.round(Number(ipnAmountRaw) * 100)
          : input.expectedAmountMinor;

      if (ipnAmountMinor !== input.expectedAmountMinor) {
        return {
          outcome: 'MISMATCH',
          paymentStatus: 'FAILED',
          providerReference: input.tranId,
          valId: input.valId,
          paidAmountMinor: ipnAmountMinor,
          currency: input.expectedCurrency,
          mismatchReason: `IPN amount (${ipnAmountMinor}) differs from expected invoice balance (${input.expectedAmountMinor}).`,
          rawResponse: { mode: 'DEV_SANDBOX_SIMULATION', ipnPayload: input.ipnPayload ?? null },
        };
      }

      return {
        outcome: 'VALIDATED',
        paymentStatus: 'VALIDATED',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor: input.expectedAmountMinor,
        currency: input.expectedCurrency,
        rawResponse: {
          mode: 'DEV_SANDBOX_SIMULATION',
          status: 'VALIDATED',
          tran_id: input.tranId,
          val_id: input.valId,
        },
      };
    }

    const qs = new URLSearchParams({
      val_id: input.valId,
      store_id: cfg.storeId ?? 'operix_sandbox',
      store_passwd: cfg.storePasswd ?? 'operix_sandbox_pass',
      v: '1',
      format: 'json',
    });

    let response: Awaited<ReturnType<PaymentHttpFetch>>;
    try {
      response = await cfg.httpFetch(
        `${cfg.baseUrl}/validator/api/validationserverAPI.php?${qs.toString()}`,
        {
          method: 'GET',
          timeoutMs: 10_000,
        },
      );
    } catch (err) {
      return {
        outcome: 'UNKNOWN',
        paymentStatus: 'UNKNOWN',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor: null,
        currency: null,
        mismatchReason: `SSLCommerz validation API timeout/network failure: ${err instanceof Error ? err.message : String(err)}`,
        rawResponse: { error: err instanceof Error ? err.message : String(err) },
      };
    }

    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      return {
        outcome: 'UNKNOWN',
        paymentStatus: 'UNKNOWN',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor: null,
        currency: null,
        mismatchReason: `SSLCommerz validation API returned transient HTTP ${response.status}.`,
        rawResponse: { httpStatus: response.status },
      };
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        outcome: 'UNKNOWN',
        paymentStatus: 'UNKNOWN',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor: null,
        currency: null,
        mismatchReason: 'Unparseable SSLCommerz validation response body.',
        rawResponse: { rawText: rawText.slice(0, 500) },
      };
    }

    const validatorStatus = String(parsed.status ?? '').toUpperCase();
    const validatorCurrency = String(parsed.currency_type ?? parsed.currency ?? '').toUpperCase();
    const rawAmount = parsed.currency_amount ?? parsed.amount;
    const paidAmountMinor =
      rawAmount !== undefined && rawAmount !== null && Number.isFinite(Number(rawAmount))
        ? Math.round(Number(rawAmount) * 100)
        : null;
    const validatorTranId = typeof parsed.tran_id === 'string' ? parsed.tran_id : input.tranId;

    if (validatorStatus !== 'VALID' && validatorStatus !== 'VALIDATED') {
      return {
        outcome: 'FAILED',
        paymentStatus: 'FAILED',
        providerReference: validatorTranId,
        valId: input.valId,
        paidAmountMinor,
        currency: validatorCurrency || null,
        mismatchReason: `SSLCommerz validation status is ${validatorStatus || 'EMPTY'}.`,
        rawResponse: parsed,
      };
    }

    if (validatorTranId !== input.tranId) {
      return {
        outcome: 'MISMATCH',
        paymentStatus: 'FAILED',
        providerReference: validatorTranId,
        valId: input.valId,
        paidAmountMinor,
        currency: validatorCurrency || null,
        mismatchReason: `Transaction ID mismatch (validator=${validatorTranId}, expected=${input.tranId}).`,
        rawResponse: parsed,
      };
    }

    if (validatorCurrency !== input.expectedCurrency.toUpperCase()) {
      return {
        outcome: 'MISMATCH',
        paymentStatus: 'FAILED',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor,
        currency: validatorCurrency || null,
        mismatchReason: `Currency mismatch (validator=${validatorCurrency}, expected=${input.expectedCurrency}).`,
        rawResponse: parsed,
      };
    }

    if (paidAmountMinor === null || paidAmountMinor !== input.expectedAmountMinor) {
      return {
        outcome: 'MISMATCH',
        paymentStatus: 'FAILED',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor,
        currency: validatorCurrency || null,
        mismatchReason: `Validated amount (${paidAmountMinor}) does not match expected amount (${input.expectedAmountMinor}).`,
        rawResponse: parsed,
      };
    }

    return {
      outcome: 'VALIDATED',
      paymentStatus: 'VALIDATED',
      providerReference: input.tranId,
      valId: input.valId,
      paidAmountMinor,
      currency: validatorCurrency,
      rawResponse: parsed,
    };
  }
}
