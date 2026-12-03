import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  CourierAmbiguousError,
  type CourierHttpFetch,
} from '../../integrations/couriers/courier-provider.interface.js';
import { PathaoAdapter } from '../../integrations/couriers/pathao.adapter.js';
import { RedxAdapter } from '../../integrations/couriers/redx.adapter.js';
import { SteadfastAdapter } from '../../integrations/couriers/steadfast.adapter.js';

function mockPathaoHttpFetch(calls: Array<{ url: string; init: RequestInit }>): CourierHttpFetch {
  return async (url, init) => {
    calls.push({ url: url as string, init: init as RequestInit });
    if ((url as string).includes('/issue-token')) {
      const payload = {
        token_type: 'Bearer',
        expires_in: 432000,
        access_token: 'mock-access-token-001',
        refresh_token: 'mock-refresh-token-001',
      };
      return {
        status: 200,
        ok: true,
        async json() { return payload; },
        async text() { return JSON.stringify(payload); },
      };
    }
    if ((url as string).includes('/stores')) {
      const payload = {
        type: 'success',
        data: {
          data: [
            { store_id: 515720, store_name: 'Default Store', is_active: 1, is_default_store: 1 },
          ],
        },
      };
      return {
        status: 200,
        ok: true,
        async json() { return payload; },
        async text() { return JSON.stringify(payload); },
      };
    }
    if ((url as string).includes('/orders') && !(url as string).includes('/info')) {
      const payload = {
        type: 'success',
        message: 'Order Created',
        data: { consignment_id: 'PTH-ORD-9999', order_status: 'Pending', delivery_fee: 60 },
      };
      return {
        status: 200,
        ok: true,
        async json() { return payload; },
        async text() { return JSON.stringify(payload); },
      };
    }
    return {
      status: 200,
      ok: true,
      async json() { return {}; },
      async text() { return '{}'; },
    };
  };
}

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

  it('uses platform env keys for Steadfast calls and webhook verification when the account has none', async () => {
    const env = {
      STEADFAST_BASE_URL: 'https://mock.packzy.test/v1',
      STEADFAST_API_KEY: 'platform-key',
      STEADFAST_SECRET_KEY: 'platform-secret',
      STEADFAST_WEBHOOK_SECRET: 'platform-hook',
    };
    const adapter = new SteadfastAdapter({ env } as unknown as ApiEnvService);

    expect(adapter.isConfigured(null)).toBe(true);
    expect(adapter.usesPlatformCredentials(null)).toBe(true);
    await expect(adapter.validateCredentials({})).resolves.toMatchObject({ valid: false });

    const statusFetch: CourierHttpFetch = async (url, init) => {
      expect(url).toBe('https://mock.packzy.test/v1/status_by_cid/123');
      expect(init.headers).toMatchObject({
        'Api-Key': 'platform-key',
        'Secret-Key': 'platform-secret',
      });
      const payload = { status: 200, delivery_status: 'delivered' };
      return {
        status: 200,
        ok: true,
        async json() { return payload; },
        async text() { return JSON.stringify(payload); },
      };
    };
    await expect(adapter.fetchTracking('123', null, statusFetch)).resolves.toMatchObject({
      rawStatus: 'delivered',
    });

    const webhook = (token: string) =>
      adapter.verifyWebhookAndNormalize({
        headers: { authorization: `Bearer ${token}` },
        body: { consignment_id: 123, status: 'delivered' },
        credentials: null,
      });
    expect(webhook('platform-hook').signatureValid).toBe(true);
    expect(webhook('wrong-token').signatureValid).toBe(false);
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

  it('Pathao adapter caches OAuth tokens and reuses on second call', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const httpFetch = mockPathaoHttpFetch(calls);
    const adapter = new PathaoAdapter();
    const creds = {
      clientId: 'test-cid',
      clientSecret: 'test-csec',
      username: 'test@pathao.com',
      password: 'lovePathao',
      baseUrl: 'https://mock.pathao.test',
    };

    const result1 = await adapter.createShipment(
      {
        shipmentId: 'shp-p1',
        orderId: 'ord-p1',
        orderNumber: 'OPX-2026-P001',
        recipientName: 'Kamal Hasan',
        recipientPhone: '+8801700000000',
        recipientAddress: 'Road 5 House 7',
        recipientDistrict: 'Dhaka',
        recipientArea: 'Gulshan',
        codAmountMinor: 150000,
        parcelWeightGrams: 300,
      },
      creds,
      httpFetch,
    );
    expect(result1.externalShipmentId).toBe('PTH-ORD-9999');
    expect(result1.trackingNumber).toBe('PTH-ORD-9999');

    const tokenCallCount1 = calls.filter((c) => c.url.includes('/issue-token')).length;
    expect(tokenCallCount1).toBe(1);

    const result2 = await adapter.createShipment(
      {
        shipmentId: 'shp-p2',
        orderId: 'ord-p2',
        orderNumber: 'OPX-2026-P002',
        recipientName: 'Nadia Rahman',
        recipientPhone: '+8801700000001',
        recipientAddress: 'Road 10 House 3',
        recipientDistrict: 'Dhaka',
        recipientArea: 'Banani',
        codAmountMinor: 200000,
        parcelWeightGrams: 1200,
      },
      creds,
      httpFetch,
    );
    expect(result2.externalShipmentId).toBe('PTH-ORD-9999');

    const tokenCallCount2 = calls.filter((c) => c.url.includes('/issue-token')).length;
    expect(tokenCallCount2).toBe(1);
  });

  it('Pathao adapter clamps item_weight to 0.5 for lightweight parcels', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const httpFetch = mockPathaoHttpFetch(calls);
    const adapter = new PathaoAdapter();
    const creds = {
      clientId: 'test-cid',
      clientSecret: 'test-csec',
      username: 'test@pathao.com',
      password: 'lovePathao',
      baseUrl: 'https://mock.pathao.test',
      storeId: '515720',
    };

    await adapter.createShipment(
      {
        shipmentId: 'shp-w1',
        orderId: 'ord-w1',
        orderNumber: 'OPX-W001',
        recipientName: 'Test User',
        recipientPhone: '+8801700000000',
        recipientAddress: 'Road 1',
        recipientDistrict: 'Dhaka',
        recipientArea: 'Mirpur',
        codAmountMinor: 50000,
        parcelWeightGrams: 100,
      },
      creds,
      httpFetch,
    );

    const orderCall = calls.find((c) => c.url.includes('/orders') && !c.url.includes('/info') && !c.url.includes('/stores'));
    expect(orderCall).toBeDefined();
    const body = JSON.parse(orderCall!.init.body as string) as Record<string, unknown>;
    expect(body.item_weight).toBe(0.5);
    expect(body.store_id).toBe(515720);
  });

  it('Pathao adapter auto-resolves default store from /stores when storeId not provided', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const httpFetch = mockPathaoHttpFetch(calls);
    const adapter = new PathaoAdapter();
    const creds = {
      clientId: 'test-cid',
      clientSecret: 'test-csec',
      username: 'test@pathao.com',
      password: 'lovePathao',
      baseUrl: 'https://mock.pathao.test',
    };

    await adapter.createShipment(
      {
        shipmentId: 'shp-s1',
        orderId: 'ord-s1',
        orderNumber: 'OPX-S001',
        recipientName: 'Test User',
        recipientPhone: '+8801700000000',
        recipientAddress: 'Road 1',
        recipientDistrict: 'Dhaka',
        recipientArea: 'Mirpur',
        codAmountMinor: 50000,
        parcelWeightGrams: 1000,
      },
      creds,
      httpFetch,
    );

    const storesCall = calls.find((c) => c.url.includes('/stores'));
    expect(storesCall).toBeDefined();

    const orderCall = calls.find((c) => c.url.includes('/orders') && !c.url.includes('/info') && !c.url.includes('/stores'));
    expect(orderCall).toBeDefined();
    const body = JSON.parse(orderCall!.init.body as string) as Record<string, unknown>;
    expect(body.store_id).toBe(515720);
  });

  it('Pathao isConfigured returns true when env fallback has credentials', () => {
    const mockEnv = {
      env: {
        PATHAO_CLIENT_ID: 'JxboWVKbgw',
        PATHAO_CLIENT_SECRET: 'XH32FAILlfWvoyuQrJ8EnWnon9jYBMXeyl0Ka8wY',
        PATHAO_USERNAME: 'codeswithrakib@gmail.com',
        PATHAO_PASSWORD: 'R@kibi$l@m1',
        PATHAO_BASE_URL: 'https://api-hermes.pathao.com',
        PATHAO_STORE_ID: '515720',
      },
    };
    const adapter = new PathaoAdapter(mockEnv as unknown as ConstructorParameters<typeof PathaoAdapter>[0]);
    expect(adapter.isConfigured(null)).toBe(true);
    expect(adapter.isConfigured({})).toBe(true);
  });
});
