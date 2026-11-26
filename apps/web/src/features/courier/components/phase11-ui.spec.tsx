import type { ShipmentDto } from '@operix/contracts';
import { describe, expect, it } from 'vitest';
import { filterShipmentsForBoardTab } from './CourierBoardView';

function buildShipment(overrides: Partial<ShipmentDto>): ShipmentDto {
  return {
    id: 'shp-1',
    tenantId: 't-1',
    orderId: 'ord-1',
    orderNumber: 'OPX-2026-000001',
    orderStatus: 'COURIER_BOOKED',
    customerName: 'Farhana Akter',
    recipientPhone: '+88017****5678',
    recipientDistrict: 'Dhaka',
    recipientArea: 'Banani',
    courierProviderId: 'prov-1',
    providerCode: 'STEADFAST',
    providerName: 'Steadfast Courier',
    courierAccountId: 'acc-1',
    accountLabel: 'Steadfast Main',
    externalShipmentId: 'SF-1',
    trackingNumber: 'SF-TRK-1',
    idempotencyKey: 'k-1',
    status: 'BOOKED',
    codAmountMinor: 252000,
    deliveryFeeMinor: 7000,
    reconciliationRequired: false,
    lastSyncedAt: null,
    createdBy: 'usr-1',
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 11 Frontend Courier Board Tabs (TEST-035)', () => {
  it('separates UNKNOWN reconciliation items strictly from active booked/RTO tabs', () => {
    const unknown = buildShipment({ id: 'u-1', status: 'UNKNOWN', reconciliationRequired: true });
    const booked = buildShipment({ id: 'b-1', status: 'BOOKED', reconciliationRequired: false });
    const rto = buildShipment({ id: 'r-1', status: 'RTO_INITIATED', reconciliationRequired: false });

    const all = [unknown, booked, rto];

    expect(filterShipmentsForBoardTab(all, 'UNKNOWN').map((x) => x.id)).toEqual(['u-1']);
    expect(filterShipmentsForBoardTab(all, 'ACTIVE').map((x) => x.id)).toEqual(['b-1']);
    expect(filterShipmentsForBoardTab(all, 'FAILED_RTO').map((x) => x.id)).toEqual(['r-1']);
  });
});
