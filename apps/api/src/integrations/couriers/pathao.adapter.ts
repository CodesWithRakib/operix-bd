import { createHmac } from 'node:crypto';
import { normalizeCourierStatus, type CourierAreaDto } from '@operix/contracts';
import {
  CourierAmbiguousError,
  CourierAuthError,
  type CourierCancelResult,
  type CourierCreateShipmentInput,
  type CourierCreateShipmentResult,
  type CourierCredentialsMap,
  type CourierFindByInvoiceResult,
  type CourierHttpFetch,
  type CourierProviderAdapter,
  type CourierTrackingResult,
  type CourierWebhookNormalizedEvent,
} from './courier-provider.interface.js';
import {
  defaultCourierHttpFetch,
  pickNumber,
  pickString,
  requestCourierJson,
  safeEqualString,
} from './http-courier-base.adapter.js';

const DEFAULT_PATHAO_BASE_URL = 'https://api-hermes.pathao.com';

export class PathaoAdapter implements CourierProviderAdapter {
  readonly code = 'PATHAO' as const;
  readonly displayName = 'Pathao Courier';
  readonly supportsApiBooking = true;
  readonly supportsWebhooks = true;

  private resolveConfig(credentials: CourierCredentialsMap | null) {
    const clientId = credentials?.clientId?.trim() ?? '';
    const clientSecret = credentials?.clientSecret?.trim() ?? '';
    const username = credentials?.username?.trim() ?? '';
    const password = credentials?.password?.trim() ?? '';
    if (!clientId || !clientSecret || !username || !password) {
      throw new CourierAuthError(
        'Pathao requires clientId, clientSecret, username, and password credentials.',
      );
    }
    return {
      baseUrl: (credentials?.baseUrl?.trim() || DEFAULT_PATHAO_BASE_URL).replace(/\/+$/, ''),
      clientId,
      clientSecret,
      username,
      password,
      storeId: credentials?.storeId?.trim() ?? null,
      webhookSecret: credentials?.webhookSecret?.trim() || clientSecret,
    };
  }

  private async issueToken(
    cfg: ReturnType<PathaoAdapter['resolveConfig']>,
    httpFetch: CourierHttpFetch,
  ): Promise<string> {
    const tokenRes = await requestCourierJson(
      `${cfg.baseUrl}/aladdin/api/v1/issue-token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          username: cfg.username,
          password: cfg.password,
          grant_type: 'password',
        }),
      },
      httpFetch,
      'Pathao OAuth',
    );
    const token = pickString(tokenRes, 'access_token');
    if (!token) {
      throw new CourierAuthError('Pathao issue-token returned no access_token.');
    }
    return token;
  }

  isConfigured(credentials: CourierCredentialsMap | null): boolean {
    return Boolean(
      credentials?.clientId?.trim() &&
        credentials?.clientSecret?.trim() &&
        credentials?.username?.trim() &&
        credentials?.password?.trim(),
    );
  }

  async validateCredentials(
    credentials: CourierCredentialsMap,
  ): Promise<{ valid: boolean; reason?: string }> {
    if (!this.isConfigured(credentials)) {
      return {
        valid: false,
        reason: 'clientId, clientSecret, username, and password are required for Pathao.',
      };
    }
    return { valid: true };
  }

  async createShipment(
    input: CourierCreateShipmentInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierCreateShipmentResult> {
    const cfg = this.resolveConfig(credentials);
    const accessToken = await this.issueToken(cfg, httpFetch);
    const storeIdNum = Number(input.pickupStoreExternalId || cfg.storeId || 0);

    const res = await requestCourierJson(
      `${cfg.baseUrl}/aladdin/api/v1/orders`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          ...(storeIdNum > 0 ? { store_id: storeIdNum } : {}),
          merchant_order_id: input.orderNumber,
          recipient_name: input.recipientName,
          recipient_phone: input.recipientPhone,
          recipient_address: `${input.recipientAddress}, ${input.recipientArea}, ${input.recipientDistrict}`,
          delivery_type: 48,
          item_type: 2,
          item_quantity: 1,
          item_weight: Number((input.parcelWeightGrams / 1000).toFixed(2)),
          amount_to_collect: Math.round(input.codAmountMinor / 100),
          special_instruction: input.notes ?? '',
        }),
      },
      httpFetch,
      'Pathao',
    );

    const data =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
    const consignmentId = pickString(data, 'consignment_id', 'id');
    const rawStatus = pickString(data, 'order_status') ?? 'Pickup_Requested';
    if (!consignmentId) {
      throw new CourierAmbiguousError(
        'Pathao create order returned no consignment_id; reconciliation required.',
        'MISSING_CONSIGNMENT_ID',
      );
    }

    const feeBdt = pickNumber(data, 'delivery_fee');
    return {
      externalShipmentId: consignmentId,
      trackingNumber: consignmentId,
      rawStatus,
      status: normalizeCourierStatus('PATHAO', rawStatus),
      deliveryFeeMinor: feeBdt !== null ? Math.round(feeBdt * 100) : null,
      rawPayload: res,
    };
  }

  async findByInvoice(
    invoiceRef: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierFindByInvoiceResult> {
    const cfg = this.resolveConfig(credentials);
    const accessToken = await this.issueToken(cfg, httpFetch);
    try {
      const res = await requestCourierJson(
        `${cfg.baseUrl}/aladdin/api/v1/orders/${encodeURIComponent(invoiceRef)}/info`,
        {
          method: 'GET',
          headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
        },
        httpFetch,
        'Pathao',
      );
      const data =
        res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
      const cid = pickString(data, 'consignment_id', 'order_consignment_id');
      const rawStatus = pickString(data, 'order_status', 'order_status_slug');
      if (!cid && !rawStatus) {
        return {
          found: false,
          externalShipmentId: null,
          trackingNumber: null,
          rawStatus: null,
          status: 'UNKNOWN',
          rawPayload: res,
        };
      }
      return {
        found: true,
        externalShipmentId: cid,
        trackingNumber: cid,
        rawStatus: rawStatus ?? 'Pickup_Requested',
        status: normalizeCourierStatus('PATHAO', rawStatus ?? 'Pickup_Requested'),
        rawPayload: res,
      };
    } catch {
      return {
        found: false,
        externalShipmentId: null,
        trackingNumber: null,
        rawStatus: null,
        status: 'UNKNOWN',
        rawPayload: {},
      };
    }
  }

  async fetchTracking(
    externalOrTrackingId: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierTrackingResult> {
    const cfg = this.resolveConfig(credentials);
    const accessToken = await this.issueToken(cfg, httpFetch);
    const res = await requestCourierJson(
      `${cfg.baseUrl}/aladdin/api/v1/orders/${encodeURIComponent(externalOrTrackingId)}/info`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      },
      httpFetch,
      'Pathao',
    );
    const data =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
    const rawStatus = pickString(data, 'order_status', 'order_status_slug') ?? 'In_Transit';
    return {
      rawStatus,
      normalizedStatus: normalizeCourierStatus('PATHAO', rawStatus),
      description: pickString(data, 'reason', 'message'),
      occurredAt: new Date(),
      rawPayload: res,
    };
  }

  async cancelShipment(
    externalOrTrackingId: string,
    reason: string,
  ): Promise<CourierCancelResult> {
    return {
      cancelled: false,
      manualCheckRequired: true,
      message: `Pathao cancellation requires merchant panel / rider coordination for ${externalOrTrackingId}: ${reason}`,
    };
  }

  async listAreas(
    search: string | undefined,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierAreaDto[]> {
    const defaults: CourierAreaDto[] = [
      { code: 'PTH-DHK-1', name: 'Dhaka North (Banani / Gulshan)', district: 'Dhaka', zoneId: 1, areaId: 10 },
      { code: 'PTH-DHK-2', name: 'Dhaka Mirpur', district: 'Dhaka', zoneId: 2, areaId: 20 },
      { code: 'PTH-CTG-1', name: 'Chattogram City', district: 'Chattogram', zoneId: 3, areaId: 30 },
    ];
    if (this.isConfigured(credentials)) {
      try {
        const cfg = this.resolveConfig(credentials);
        const token = await this.issueToken(cfg, httpFetch);
        const res = await requestCourierJson(
          `${cfg.baseUrl}/aladdin/api/v1/city-list`,
          { method: 'GET', headers: { authorization: `Bearer ${token}` } },
          httpFetch,
          'Pathao Areas',
        );
        const rawData =
          res.data && typeof res.data === 'object' && Array.isArray((res.data as Record<string, unknown>).data)
            ? ((res.data as Record<string, unknown>).data as Array<Record<string, unknown>>)
            : [];
        if (rawData.length > 0) {
          const mapped = rawData.map((c) => ({
            code: `PTH-${String(c.city_id ?? c.id ?? '0')}`,
            name: String(c.city_name ?? 'Area'),
            district: String(c.city_name ?? 'Bangladesh'),
            zoneId: c.city_id ? String(c.city_id) : null,
          }));
          const q = search?.trim().toLowerCase();
          return q ? mapped.filter((a) => a.name.toLowerCase().includes(q)) : mapped;
        }
      } catch {
        // Fall back to curated Dhaka/BD zones when live Pathao sandbox unreachable
      }
    }
    const q = search?.trim().toLowerCase();
    return q
      ? defaults.filter((a) => a.name.toLowerCase().includes(q) || a.district.toLowerCase().includes(q))
      : defaults;
  }

  verifyWebhookAndNormalize(input: {
    rawBody: Buffer;
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const suppliedSig = input.headers['x-pathao-signature']?.trim() ?? '';
    const secret = input.credentials?.webhookSecret?.trim() || input.credentials?.clientSecret?.trim() || '';
    const expectedHmac = secret
      ? createHmac('sha256', secret).update(input.rawBody).digest('hex')
      : '';
    const signatureValid =
      secret.length > 0 &&
      (safeEqualString(secret, suppliedSig) || safeEqualString(expectedHmac, suppliedSig));

    const rawStatus = pickString(input.body, 'event', 'order_status', 'status') ?? 'In_Transit';
    const consignmentId = pickString(input.body, 'consignment_id');
    const orderNumber = pickString(input.body, 'merchant_order_id');
    const updatedAt = pickString(input.body, 'updated_at', 'timestamp');
    const occurredAt = updatedAt && !Number.isNaN(Date.parse(updatedAt)) ? new Date(updatedAt) : new Date();

    return {
      externalEventId:
        pickString(input.body, 'event_id') ??
        `pth:${consignmentId ?? orderNumber ?? 'unknown'}:${rawStatus}:${occurredAt.getTime()}`,
      externalShipmentId: consignmentId,
      trackingNumber: consignmentId,
      orderNumber,
      rawStatus,
      normalizedStatus: normalizeCourierStatus('PATHAO', rawStatus),
      description: pickString(input.body, 'reason', 'message'),
      occurredAt,
      signatureValid,
    };
  }
}
