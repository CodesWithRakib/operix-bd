import { normalizeCourierStatus, type CourierAreaDto } from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';
import type {
  CourierCancelResult,
  CourierCreateShipmentInput,
  CourierCreateShipmentResult,
  CourierCredentialsMap,
  CourierFindByInvoiceResult,
  CourierProviderAdapter,
  CourierTrackingResult,
  CourierWebhookNormalizedEvent,
} from './courier-provider.interface.js';
import { pickString, safeEqualString } from './http-courier-base.adapter.js';

export class PaperflyAdapter implements CourierProviderAdapter {
  readonly code = 'PAPERFLY' as const;
  readonly displayName = 'Paperfly WINGS';
  readonly supportsApiBooking = false;
  readonly supportsWebhooks = false;

  private isFeatureEnabled(): boolean {
    return Reflect.get(process.env, 'PAPERFLY_WINGS_ENABLED') === 'true';
  }

  isConfigured(credentials: CourierCredentialsMap | null): boolean {
    return Boolean(
      this.isFeatureEnabled() &&
        credentials?.username?.trim() &&
        credentials?.password?.trim() &&
        credentials?.apiKey?.trim(),
    );
  }

  async validateCredentials(
    credentials: CourierCredentialsMap,
  ): Promise<{ valid: boolean; reason?: string }> {
    if (!this.isFeatureEnabled()) {
      return {
        valid: false,
        reason: 'Paperfly WINGS requires commercial agreement (PAPERFLY_WINGS_ENABLED).',
      };
    }
    if (!this.isConfigured(credentials)) {
      return { valid: false, reason: 'Paperfly WINGS username, password, and apiKey are required.' };
    }
    return { valid: true };
  }

  async createShipment(_input: CourierCreateShipmentInput): Promise<CourierCreateShipmentResult> {
    throw new DomainException(
      'CHANNEL_NOT_CONNECTED',
      'Paperfly WINGS booking requires commercial merchant agreement and API credentials.',
    );
  }

  async findByInvoice(): Promise<CourierFindByInvoiceResult> {
    return {
      found: false,
      externalShipmentId: null,
      trackingNumber: null,
      rawStatus: null,
      status: 'UNKNOWN',
      rawPayload: {},
    };
  }

  async fetchTracking(): Promise<CourierTrackingResult> {
    throw new DomainException(
      'CHANNEL_NOT_CONNECTED',
      'Paperfly WINGS tracking requires active commercial credentials.',
    );
  }

  async cancelShipment(_id: string, reason: string): Promise<CourierCancelResult> {
    return {
      cancelled: false,
      manualCheckRequired: true,
      message: `Paperfly WINGS manual cancellation review required (${reason}).`,
    };
  }

  async listAreas(): Promise<CourierAreaDto[]> {
    return [];
  }

  verifyWebhookAndNormalize(input: {
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const token = input.headers['x-paperfly-key']?.trim() ?? '';
    const expected = input.credentials?.apiKey?.trim() ?? '';
    const signatureValid = expected.length > 0 && safeEqualString(expected, token);
    const rawStatus = pickString(input.body, 'status') ?? 'unknown';
    return {
      externalEventId:
        pickString(input.body, 'event_id') ?? `pf:${pickString(input.body, 'order_id') ?? Date.now()}`,
      externalShipmentId: pickString(input.body, 'order_id', 'tracking_number'),
      trackingNumber: pickString(input.body, 'tracking_number'),
      orderNumber: pickString(input.body, 'merchant_order_ref'),
      rawStatus,
      normalizedStatus: normalizeCourierStatus('PAPERFLY', rawStatus),
      description: pickString(input.body, 'message'),
      occurredAt: new Date(),
      signatureValid,
    };
  }
}
