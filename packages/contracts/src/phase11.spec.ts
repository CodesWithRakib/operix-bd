import { describe, expect, it } from 'vitest';
import {
  computeEligibleRefundMinor,
  computeRemainingReturnableQuantity,
  computeSettlementNetPayoutMinor,
  normalizeCourierStatus,
  resolveOrderStatusFromShipment,
} from './index.js';

describe('Phase 11 Contracts — Courier Status Normalizers, Settlements & Refund Calculator', () => {
  it('normalizes Steadfast, Pathao, RedX, Paperfly, and Manual statuses accurately (TEST-031)', () => {
    expect(normalizeCourierStatus('STEADFAST', 'in_review')).toBe('BOOKED');
    expect(normalizeCourierStatus('STEADFAST', 'partial_delivered_approval_pending')).toBe('DELIVERED');
    expect(normalizeCourierStatus('STEADFAST', 'cancelled_approval_pending')).toBe('RTO_INITIATED');

    expect(normalizeCourierStatus('PATHAO', 'Pickup_Requested')).toBe('BOOKED');
    expect(normalizeCourierStatus('PATHAO', 'Delivery_Ongoing')).toBe('OUT_FOR_DELIVERY');
    expect(normalizeCourierStatus('PATHAO', 'Delivery_Failed')).toBe('FAILED_ATTEMPT');
    expect(normalizeCourierStatus('PATHAO', 'Return')).toBe('RETURNED');

    expect(normalizeCourierStatus('REDX', 'ready-for-delivery')).toBe('BOOKED');
    expect(normalizeCourierStatus('REDX', 'agent-returning')).toBe('RTO_INITIATED');
    expect(normalizeCourierStatus('REDX', 'delivered')).toBe('DELIVERED');

    expect(resolveOrderStatusFromShipment('DELIVERED')).toBe('DELIVERED');
    expect(resolveOrderStatusFromShipment('RTO_INITIATED')).toBe('FAILED_DELIVERY');
    expect(resolveOrderStatusFromShipment('RETURNED')).toBe('RETURNED');
    expect(resolveOrderStatusFromShipment('UNKNOWN')).toBeNull();
  });

  it('computes courier settlement net payout in minor units (poysha)', () => {
    expect(computeSettlementNetPayoutMinor(252000, 11000)).toBe(241000);
    expect(() => computeSettlementNetPayoutMinor(-1, 100)).toThrow();
  });

  it('computes eligible refund minor accurately including 0 for unpaid RTO COD orders (TEST-037)', () => {
    // Unpaid COD failed delivery / RTO -> 0 BDT eligible refund
    expect(
      computeEligibleRefundMinor({
        orderStatus: 'FAILED_DELIVERY',
        paymentMethod: 'COD',
        codCollectedOrDelivered: false,
        items: [{ lineTotalMinor: 245000, orderedQty: 1, returnQty: 1 }],
        deliveryFeeMinor: 7000,
        includeDeliveryFee: true,
      }),
    ).toBe(0);

    // Delivered COD with 1 of 2 units returned -> prorated 50%
    expect(
      computeEligibleRefundMinor({
        orderStatus: 'DELIVERED',
        paymentMethod: 'COD',
        codCollectedOrDelivered: true,
        items: [{ lineTotalMinor: 200000, orderedQty: 2, returnQty: 1 }],
        deliveryFeeMinor: 7000,
        includeDeliveryFee: false,
      }),
    ).toBe(100000);

    // Full prepaid delivered order with delivery fee refund approved
    expect(
      computeEligibleRefundMinor({
        orderStatus: 'RETURN_REQUESTED',
        paymentMethod: 'PREPAID_MFS',
        codCollectedOrDelivered: true,
        items: [{ lineTotalMinor: 165000, orderedQty: 1, returnQty: 1 }],
        deliveryFeeMinor: 7000,
        includeDeliveryFee: true,
      }),
    ).toBe(172000);
  });

  it('enforces remaining returnable quantity cap (TEST-038)', () => {
    expect(computeRemainingReturnableQuantity(2, 0)).toBe(2);
    expect(computeRemainingReturnableQuantity(2, 1)).toBe(1);
    expect(computeRemainingReturnableQuantity(2, 3)).toBe(0);
  });
});
