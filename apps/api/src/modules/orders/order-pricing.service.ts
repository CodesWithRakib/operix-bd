import { Injectable } from '@nestjs/common';
import {
  calculateOrderPricing,
  type OrderPricingLineInput,
  type OrderPricingResult,
  type PaymentMethod,
} from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';

@Injectable()
export class OrderPricingService {
  computeOrderTotals(input: {
    items: OrderPricingLineInput[];
    discountMinor: number;
    deliveryFeeMinor: number;
    paymentMethod: PaymentMethod;
  }): OrderPricingResult {
    try {
      return calculateOrderPricing(input);
    } catch (err) {
      throw new DomainException(
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Invalid order pricing parameters.',
      );
    }
  }
}
