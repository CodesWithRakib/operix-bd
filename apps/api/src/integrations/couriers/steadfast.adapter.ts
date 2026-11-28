import { resolveSteadfastCredentials, type SteadfastCredentials } from '@operix/config';
import { normalizeCourierStatus, type CourierAreaDto } from '@operix/contracts';
import type { ApiEnvService } from '../../core/config/core-config.module.js';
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
  pickNumber,
  pickString,
  requestCourierJson,
  safeEqualString,
} from './http-courier-base.adapter.js';

export class SteadfastAdapter implements CourierProviderAdapter {
  readonly code = 'STEADFAST' as const;
  readonly displayName = 'Steadfast Courier';
  readonly supportsApiBooking = true;
  readonly supportsWebhooks = true;

  constructor(private readonly envService?: ApiEnvService) {}

  private resolveConfig(credentials: CourierCredentialsMap | null): SteadfastCredentials {
    const config = resolveSteadfastCredentials(credentials, this.envService?.env);
    if (!config) {
      throw new CourierAuthError('Steadfast requires apiKey and secretKey credentials.');
    }
    return config;
  }

  isConfigured(credentials: CourierCredentialsMap | null): boolean {
    return resolveSteadfastCredentials(credentials, this.envService?.env) !== null;
  }

  usesPlatformCredentials(credentials: CourierCredentialsMap | null): boolean {
    return resolveSteadfastCredentials(credentials, this.envService?.env)?.source === 'PLATFORM';
  }

  async validateCredentials(
    credentials: CourierCredentialsMap,
  ): Promise<{ valid: boolean; reason?: string }> {
    // Client-owned accounts must bring their own pair; platform env keys never count here.
    if (!credentials.apiKey?.trim() || !credentials.secretKey?.trim()) {
      return { valid: false, reason: 'apiKey and secretKey are required for Steadfast.' };
    }
    return { valid: true };
  }

  async createShipment(
    input: CourierCreateShipmentInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierCreateShipmentResult> {
    const cfg = this.resolveConfig(credentials);
    const body = await requestCourierJson(
      `${cfg.baseUrl}/create_order`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Api-Key': cfg.apiKey,
          'Secret-Key': cfg.secretKey,
        },
        body: JSON.stringify({
          invoice: input.orderNumber,
          recipient_name: input.recipientName,
          recipient_phone: input.recipientPhone,
          recipient_address: `${input.recipientAddress}, ${input.recipientArea}, ${input.recipientDistrict}`,
          cod_amount: Math.round(input.codAmountMinor / 100),
          note: input.notes ?? '',
        }),
      },
      httpFetch,
      'Steadfast',
    );

    const statusCode = pickNumber(body, 'status');
    if (statusCode !== null && statusCode >= 400 && statusCode !== 200) {
      throw new CourierRejectedError(
        pickString(body, 'message') ?? 'Steadfast create_order rejected request.',
        body,
      );
    }

    const consignment =
      body.consignment && typeof body.consignment === 'object'
        ? (body.consignment as Record<string, unknown>)
        : body;

    const externalShipmentId = pickString(consignment, 'consignment_id', 'id');
    const trackingNumber = pickString(consignment, 'tracking_code', 'tracking_id') ?? externalShipmentId;
    const rawStatus = pickString(consignment, 'status') ?? 'in_review';

    if (!externalShipmentId || !trackingNumber) {
      throw new CourierAmbiguousError(
        'Steadfast create_order returned no consignment_id; reconciliation required.',
        'MISSING_CONSIGNMENT_ID',
      );
    }

    const feeBdt = pickNumber(consignment, 'delivery_charge');
    return {
      externalShipmentId,
      trackingNumber,
      rawStatus,
      status: normalizeCourierStatus('STEADFAST', rawStatus),
      deliveryFeeMinor: feeBdt !== null ? Math.round(feeBdt * 100) : null,
      rawPayload: body,
    };
  }

  async findByInvoice(
    invoiceRef: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierFindByInvoiceResult> {
    const cfg = this.resolveConfig(credentials);
    try {
      const body = await requestCourierJson(
        `${cfg.baseUrl}/status_by_invoice/${encodeURIComponent(invoiceRef)}`,
        {
          method: 'GET',
          headers: {
            'Api-Key': cfg.apiKey,
            'Secret-Key': cfg.secretKey,
          },
        },
        httpFetch,
        'Steadfast',
      );

      const rawStatus = pickString(body, 'delivery_status', 'status');
      const externalShipmentId = pickString(body, 'consignment_id', 'id');
      const trackingNumber = pickString(body, 'tracking_code', 'tracking_id') ?? externalShipmentId;
      if (!rawStatus && !externalShipmentId) {
        return {
          found: false,
          externalShipmentId: null,
          trackingNumber: null,
          rawStatus: null,
          status: 'UNKNOWN',
          rawPayload: body,
        };
      }

      return {
        found: true,
        externalShipmentId,
        trackingNumber,
        rawStatus: rawStatus ?? 'in_review',
        status: normalizeCourierStatus('STEADFAST', rawStatus ?? 'in_review'),
        rawPayload: body,
      };
    } catch (err) {
      if (err instanceof CourierRejectedError) {
        return {
          found: false,
          externalShipmentId: null,
          trackingNumber: null,
          rawStatus: null,
          status: 'UNKNOWN',
          rawPayload: err.details ?? {},
        };
      }
      throw err;
    }
  }

  async fetchTracking(
    externalOrTrackingId: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierTrackingResult> {
    const cfg = this.resolveConfig(credentials);
    const body = await requestCourierJson(
      `${cfg.baseUrl}/status_by_cid/${encodeURIComponent(externalOrTrackingId)}`,
      {
        method: 'GET',
        headers: {
          'Api-Key': cfg.apiKey,
          'Secret-Key': cfg.secretKey,
        },
      },
      httpFetch,
      'Steadfast',
    );
    const rawStatus = pickString(body, 'delivery_status', 'status') ?? 'unknown';
    return {
      rawStatus,
      normalizedStatus: normalizeCourierStatus('STEADFAST', rawStatus),
      description: pickString(body, 'message', 'tracking_message'),
      occurredAt: new Date(),
      rawPayload: body,
    };
  }

  async cancelShipment(
    externalOrTrackingId: string,
    reason: string,
  ): Promise<CourierCancelResult> {
    return {
      cancelled: false,
      manualCheckRequired: true,
      message: `Steadfast requires pickup hub / merchant portal confirmation for consignment ${externalOrTrackingId}: ${reason}`,
    };
  }

  async listAreas(search?: string): Promise<CourierAreaDto[]> {
    const defaults: CourierAreaDto[] = [
      { code: 'SF-DHK-BAN', name: 'Banani', district: 'Dhaka' },
      { code: 'SF-DHK-MIR', name: 'Mirpur 10', district: 'Dhaka' },
      { code: 'SF-DHK-UTT', name: 'Uttara', district: 'Dhaka' },
      { code: 'SF-CTG-NAS', name: 'Nasirabad', district: 'Chattogram' },
    ];
    const q = search?.trim().toLowerCase();
    return q
      ? defaults.filter((d) => d.name.toLowerCase().includes(q) || d.district.toLowerCase().includes(q))
      : defaults;
  }

  verifyWebhookAndNormalize(input: {
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const authHeader = input.headers.authorization ?? '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : input.headers['x-steadfast-token']?.trim() ?? '';

    const expectedSecret =
      resolveSteadfastCredentials(input.credentials, this.envService?.env)?.webhookSecret ?? '';
    const signatureValid = expectedSecret.length > 0 && safeEqualString(expectedSecret, bearer);

    const rawStatus = pickString(input.body, 'status', 'delivery_status') ?? 'unknown';
    const consignmentId = pickString(input.body, 'consignment_id', 'id');
    const trackingNumber = pickString(input.body, 'tracking_code', 'tracking_id') ?? consignmentId;
    const orderNumber = pickString(input.body, 'invoice');
    const updatedAt = pickString(input.body, 'updated_at');
    const occurredAt = updatedAt && !Number.isNaN(Date.parse(updatedAt)) ? new Date(updatedAt) : new Date();
    const externalEventId =
      pickString(input.body, 'event_id') ??
      `sf:${consignmentId ?? trackingNumber ?? orderNumber ?? 'unknown'}:${rawStatus}:${occurredAt.getTime()}`;

    return {
      externalEventId,
      externalShipmentId: consignmentId,
      trackingNumber,
      orderNumber,
      rawStatus,
      normalizedStatus: normalizeCourierStatus('STEADFAST', rawStatus),
      description: pickString(input.body, 'tracking_message', 'message'),
      occurredAt,
      signatureValid,
    };
  }
}
