import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CourierAmbiguousError,
  type CourierHttpFetch,
} from '../../integrations/couriers/courier-provider.interface.js';
import { PathaoAdapter } from '../../integrations/couriers/pathao.adapter.js';
import { RedxAdapter } from '../../integrations/couriers/redx.adapter.js';
import { SteadfastAdapter } from '../../integrations/couriers/steadfast.adapter.js';

describe('Phase 11 Courier Adapters Unit Tests (TEST-031, TEST-032)', () => {
  it('throws CourierAmbiguousError on Steadfast timeout and reconciles existing parcel via status_by_invoice (TEST-032)', async () => {
    const adapter = new SteadfastAdapter();
    const creds = { apiKey: 'sf-key', secretKey: 'sf-sec', baseUrl: 'https://mock.packzy.test/v1' };

    const timeoutFetch: CourierHttpFetch = async () => {
      throw new Error('DOMException: The operation timed out');
    };

    await expect(
      adapter.createShipment(
        {
          shipmentId: 'shp-1',
          orderId: 'ord-1',
          orderNumber: 'OPX-2026-000099',
          recipientName: 'Farhana Akter',
          recipientPhone: '+8801712345678',
          recipientAddress: 'House 24 Road 11',
          recipientDistrict: 'Dhaka',
          recipientArea: 'Banani',
          codAmountMinor: 252000,
          parcelWeightGrams: 500,
        },
        creds,
        timeoutFetch,
      ),
    ).rejects.toBeInstanceOf(CourierAmbiguousError);

    const reconcileFetch: CourierHttpFetch = async (url) => {
      expect(url).toContain('/status_by_invoice/OPX-2026-000099');
      return {
        status: 200,
        ok: true,
        async json() {
          return {
            status: 200,
            consignment_id: 998877,
            tracking_code: 'SF-998877',
            delivery_status: 'in_review',
          };
        },
        async text() {
          return JSON.stringify({
            status: 200,
            consignment_id: 998877,
            tracking_code: 'SF-998877',
            delivery_status: 'in_review',
          });
        },
      };
    };

    const reconciled = await adapter.findByInvoice('OPX-2026-000099', creds, reconcileFetch);
    expect(reconciled.found).toBe(true);
    expect(reconciled.externalShipmentId).toBe('998877');
    expect(reconciled.trackingNumber).toBe('SF-998877');
    expect(reconciled.status).toBe('BOOKED');
  });

  it('verifies Pathao HMAC signature and RedX bearer webhook payloads cleanly (TEST-031)', () => {
    const pathao = new PathaoAdapter();
    const rawBody = Buffer.from(
      JSON.stringify({
        event: 'Delivery_Ongoing',
        consignment_id: 'PTH-1234',
        merchant_order_id: 'OPX-2026-000100',
        event_id: 'pth-evt-1',
      }),
    );
    const sig = createHmac('sha256', 'pathao-secret-01').update(rawBody).digest('hex');

    const parsedPathao = pathao.verifyWebhookAndNormalize({
      rawBody,
      headers: { 'x-pathao-signature': sig },
      body: JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>,
      credentials: { clientSecret: 'pathao-secret-01' },
    });
    expect(parsedPathao.signatureValid).toBe(true);
    expect(parsedPathao.normalizedStatus).toBe('OUT_FOR_DELIVERY');
    expect(parsedPathao.externalShipmentId).toBe('PTH-1234');

    const redx = new RedxAdapter();
    const parsedRedx = redx.verifyWebhookAndNormalize({
      headers: { authorization: 'Bearer redx-secret-token' },
      body: {
        tracking_number: 'RDX-777',
        status: 'agent-returning',
        event_id: 'rdx-evt-1',
      },
      credentials: { accessToken: 'redx-secret-token' },
    });
    expect(parsedRedx.signatureValid).toBe(true);
    expect(parsedRedx.normalizedStatus).toBe('RTO_INITIATED');
  });
});
