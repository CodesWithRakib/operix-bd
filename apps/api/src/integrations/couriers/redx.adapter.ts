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
  CourierRejectedError,
  type CourierTrackingResult,
  type CourierWebhookNormalizedEvent,
} from './courier-provider.interface.js';
import {
  defaultCourierHttpFetch,
  pickString,
  requestCourierJson,
  safeEqualString,
} from './http-courier-base.adapter.js';

const DEFAULT_REDX_BASE_URL = 'https://openapi.redx.com.bd/v1.0.0-beta';

export class RedxAdapter implements CourierProviderAdapter {
  readonly code = 'REDX' as const;
  readonly displayName = 'RedX Logistics';
  readonly supportsApiBooking = true;
  readonly supportsWebhooks = true;

  private resolveConfig(credentials: CourierCredentialsMap | null) {
    const accessToken = credentials?.accessToken?.trim() ?? '';
    if (!accessToken) {
      throw new CourierAuthError('RedX requires a Bearer accessToken credential.');
    }
    return {
      baseUrl: (credentials?.baseUrl?.trim() || DEFAULT_REDX_BASE_URL).replace(/\/+$/, ''),
      accessToken,
      pickupStoreId: credentials?.pickupStoreId?.trim() ?? null,
      webhookSecret: credentials?.webhookSecret?.trim() || accessToken,
    };
  }

  isConfigured(credentials: CourierCredentialsMap | null): boolean {
    return Boolean(credentials?.accessToken?.trim());
  }

  async validateCredentials(
    credentials: CourierCredentialsMap,
  ): Promise<{ valid: boolean; reason?: string }> {
    if (!this.isConfigured(credentials)) {
      return { valid: false, reason: 'Bearer accessToken is required for RedX.' };
    }
    return { valid: true };
  }

  async createShipment(
    input: CourierCreateShipmentInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierCreateShipmentResult> {
    const cfg = this.resolveConfig(credentials);
    const pickupStoreId = input.pickupStoreExternalId || cfg.pickupStoreId;
    if (!pickupStoreId) {
      throw new CourierRejectedError(
        'RedX requires a pickupStoreId configured on the courier account or selected store.',
      );
    }

    const res = await requestCourierJson(
      `${cfg.baseUrl}/parcel`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'API-ACCESS-TOKEN': `Bearer ${cfg.accessToken}`,
        },
        body: JSON.stringify({
          customer_name: input.recipientName,
          customer_phone: input.recipientPhone,
          delivery_area: input.recipientArea,
          customer_address: `${input.recipientAddress}, ${input.recipientDistrict}`,
          merchant_invoice_id: input.orderNumber,
          cash_collection_amount: String(Math.round(input.codAmountMinor / 100)),
          parcel_weight: input.parcelWeightGrams,
          pickup_store_id: pickupStoreId,
          instruction: input.notes ?? '',
        }),
      },
      httpFetch,
      'RedX',
    );

    const trackingId = pickString(res, 'tracking_id', 'id');
    if (!trackingId) {
      throw new CourierAmbiguousError(
        'RedX parcel creation returned no tracking_id; reconciliation required.',
        'MISSING_TRACKING_ID',
      );
    }

    return {
      externalShipmentId: trackingId,
      trackingNumber: trackingId,
      rawStatus: 'ready-for-delivery',
      status: 'BOOKED',
      deliveryFeeMinor: null,
      rawPayload: res,
    };
  }

  async findByInvoice(
    invoiceRef: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierFindByInvoiceResult> {
    const cfg = this.resolveConfig(credentials);
    try {
      const res = await requestCourierJson(
        `${cfg.baseUrl}/parcel/info/${encodeURIComponent(invoiceRef)}`,
        {
          method: 'GET',
          headers: { 'API-ACCESS-TOKEN': `Bearer ${cfg.accessToken}` },
        },
        httpFetch,
        'RedX',
      );
      const parcel =
        res.parcel && typeof res.parcel === 'object' ? (res.parcel as Record<string, unknown>) : res;
      const trackingId = pickString(parcel, 'tracking_id');
      const rawStatus = pickString(parcel, 'status');
      if (!trackingId) {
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
        externalShipmentId: trackingId,
        trackingNumber: trackingId,
        rawStatus: rawStatus ?? 'ready-for-delivery',
        status: normalizeCourierStatus('REDX', rawStatus ?? 'ready-for-delivery'),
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
    const res = await requestCourierJson(
      `${cfg.baseUrl}/parcel/info/${encodeURIComponent(externalOrTrackingId)}`,
      {
        method: 'GET',
        headers: { 'API-ACCESS-TOKEN': `Bearer ${cfg.accessToken}` },
      },
      httpFetch,
      'RedX',
    );
    const parcel =
      res.parcel && typeof res.parcel === 'object' ? (res.parcel as Record<string, unknown>) : res;
    const rawStatus = pickString(parcel, 'status') ?? 'in-transit';
    return {
      rawStatus,
      normalizedStatus: normalizeCourierStatus('REDX', rawStatus),
      description: pickString(parcel, 'message_en', 'message'),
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
      message: `RedX parcel ${externalOrTrackingId} marked for hub cancellation check (${reason}).`,
    };
  }

  async listAreas(
    search: string | undefined,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierAreaDto[]> {
    const defaults: CourierAreaDto[] = [
      { code: 'RDX-BAN', name: 'Banani', district: 'Dhaka', areaId: 1 },
      { code: 'RDX-MIR', name: 'Mirpur 10', district: 'Dhaka', areaId: 2 },
      { code: 'RDX-DHA', name: 'Dhanmondi', district: 'Dhaka', areaId: 3 },
    ];
    if (this.isConfigured(credentials)) {
      try {
        const cfg = this.resolveConfig(credentials);
        const res = await requestCourierJson(
          `${cfg.baseUrl}/areas`,
          { method: 'GET', headers: { 'API-ACCESS-TOKEN': `Bearer ${cfg.accessToken}` } },
          httpFetch,
          'RedX Areas',
        );
        const list = Array.isArray(res.areas)
          ? (res.areas as Array<Record<string, unknown>>)
          : [];
        if (list.length > 0) {
          const mapped = list.map((a) => ({
            code: `RDX-${String(a.id ?? '')}`,
            name: String(a.name ?? ''),
            district: String(a.district_name ?? a.division_name ?? 'Bangladesh'),
            areaId: a.id ? Number(a.id) : null,
          }));
          const q = search?.trim().toLowerCase();
          return q ? mapped.filter((x) => x.name.toLowerCase().includes(q)) : mapped;
        }
      } catch {
        // Graceful fallback
      }
    }
    const q = search?.trim().toLowerCase();
    return q ? defaults.filter((x) => x.name.toLowerCase().includes(q)) : defaults;
  }

  verifyWebhookAndNormalize(input: {
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const token =
      input.headers['x-redx-signature']?.trim() ||
      input.headers.authorization?.replace(/^Bearer\s+/i, '').trim() ||
      '';
    const expected = input.credentials?.webhookSecret?.trim() || input.credentials?.accessToken?.trim() || '';
    const signatureValid = expected.length > 0 && safeEqualString(expected, token);

    const rawStatus = pickString(input.body, 'status', 'current_status') ?? 'in-transit';
    const trackingId = pickString(input.body, 'tracking_number', 'tracking_id');
    const orderNumber = pickString(input.body, 'merchant_invoice_id', 'invoice_number');
    return {
      externalEventId:
        pickString(input.body, 'event_id') ??
        `rdx:${trackingId ?? orderNumber ?? 'unknown'}:${rawStatus}:${Date.now()}`,
      externalShipmentId: trackingId,
      trackingNumber: trackingId,
      orderNumber,
      rawStatus,
      normalizedStatus: normalizeCourierStatus('REDX', rawStatus),
      description: pickString(input.body, 'message_en', 'message'),
      occurredAt: new Date(),
      signatureValid,
    };
  }
}
