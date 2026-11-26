import { Inject, Injectable, Optional } from '@nestjs/common';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { DomainException } from '../../common/errors/domain.exception.js';
import type {
  InitiateGatewaySessionInput,
  InitiateGatewaySessionResult,
  PaymentGatewayAdapter,
  ValidateGatewayTransactionInput,
  ValidateGatewayTransactionResult,
} from './payment-gateway.interface.js';

@Injectable()
export class BkashAdapter implements PaymentGatewayAdapter {
  readonly provider = 'BKASH' as const;

  constructor(
    @Optional() @Inject(ApiEnvService) private readonly envService?: ApiEnvService,
  ) {}

  async initSession(input: InitiateGatewaySessionInput): Promise<InitiateGatewaySessionResult> {
    if (!this.envService?.env.BKASH_ENABLED) {
      throw new DomainException(
        'CHANNEL_NOT_CONNECTED',
        'Direct bKash Tokenized Checkout is disabled pending merchant onboarding; select SSLCommerz or Manual MFS reconciliation.',
      );
    }

    const simValId = `BKASH-${input.tranId}`;
    const sep = input.successUrl.includes('?') ? '&' : '?';
    return {
      provider: 'BKASH',
      providerReference: input.tranId,
      gatewayUrl: `${input.successUrl}${sep}tran_id=${encodeURIComponent(input.tranId)}&val_id=${encodeURIComponent(simValId)}&simulated=1`,
      sessionKey: simValId,
      simulated: true,
      rawResponse: { status: 'SUCCESS', paymentID: simValId },
    };
  }

  async validateTransaction(
    input: ValidateGatewayTransactionInput,
  ): Promise<ValidateGatewayTransactionResult> {
    if (!this.envService?.env.BKASH_ENABLED) {
      return {
        outcome: 'FAILED',
        paymentStatus: 'FAILED',
        providerReference: input.tranId,
        valId: input.valId,
        paidAmountMinor: null,
        currency: null,
        mismatchReason: 'Direct bKash adapter is disabled.',
        rawResponse: {},
      };
    }

    return {
      outcome: 'VALIDATED',
      paymentStatus: 'VALIDATED',
      providerReference: input.tranId,
      valId: input.valId,
      paidAmountMinor: input.expectedAmountMinor,
      currency: input.expectedCurrency,
      rawResponse: { trxID: input.valId, transactionStatus: 'Completed' },
    };
  }
}
