import type { CourierAreaDto, CourierProviderCode, ShipmentStatus } from '@operix/contracts';

export class CourierAmbiguousError extends Error {
  constructor(message: string, readonly rawCode?: string) {
    super(message);
    this.name = 'CourierAmbiguousError';
  }
}

export class CourierAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CourierAuthError';
  }
}

export class CourierRejectedError extends Error {
  constructor(message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'CourierRejectedError';
  }
}

export interface CourierCreateShipmentInput {
  shipmentId: string;
  orderId: string;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  recipientDistrict: string;
  recipientArea: string;
  codAmountMinor: number;
  parcelWeightGrams: number;
  pickupStoreExternalId?: string | null;
  notes?: string | null;
}

export interface CourierCreateShipmentResult {
  externalShipmentId: string;
  trackingNumber: string;
  rawStatus: string;
  status: ShipmentStatus;
  deliveryFeeMinor: number | null;
  rawPayload: Record<string, unknown>;
}

export interface CourierFindByInvoiceResult {
  found: boolean;
  externalShipmentId: string | null;
  trackingNumber: string | null;
  rawStatus: string | null;
  status: ShipmentStatus;
  rawPayload: Record<string, unknown>;
}

export interface CourierTrackingResult {
  rawStatus: string;
  normalizedStatus: ShipmentStatus;
  description: string | null;
  occurredAt: Date;
  rawPayload: Record<string, unknown>;
}

export interface CourierCancelResult {
  cancelled: boolean;
  manualCheckRequired: boolean;
  message: string;
}

export interface CourierWebhookNormalizedEvent {
  externalEventId: string;
  externalShipmentId: string | null;
  trackingNumber: string | null;
  orderNumber: string | null;
  rawStatus: string;
  normalizedStatus: ShipmentStatus;
  description: string | null;
  occurredAt: Date;
  signatureValid: boolean;
}

export type CourierCredentialsMap = Record<string, string>;

export interface CourierHttpResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type CourierHttpFetch = (
  url: string,
  init: RequestInit & { timeoutMs?: number },
) => Promise<CourierHttpResponse>;

export interface CourierProviderAdapter {
  readonly code: CourierProviderCode;
  readonly displayName: string;
  readonly supportsApiBooking: boolean;
  readonly supportsWebhooks: boolean;

  isConfigured(credentials: CourierCredentialsMap | null): boolean;
  /** True when calls for this account run on server environment credentials. */
  usesPlatformCredentials?(credentials: CourierCredentialsMap | null): boolean;
  validateCredentials(credentials: CourierCredentialsMap): Promise<{ valid: boolean; reason?: string }>;
  createShipment(
    input: CourierCreateShipmentInput,
    credentials: CourierCredentialsMap | null,
    httpFetch?: CourierHttpFetch,
  ): Promise<CourierCreateShipmentResult>;
  findByInvoice(
    invoiceRef: string,
    credentials: CourierCredentialsMap | null,
    httpFetch?: CourierHttpFetch,
  ): Promise<CourierFindByInvoiceResult>;
  fetchTracking(
    externalOrTrackingId: string,
    credentials: CourierCredentialsMap | null,
    httpFetch?: CourierHttpFetch,
  ): Promise<CourierTrackingResult>;
  cancelShipment(
    externalOrTrackingId: string,
    reason: string,
    credentials: CourierCredentialsMap | null,
    httpFetch?: CourierHttpFetch,
  ): Promise<CourierCancelResult>;
  listAreas(
    search: string | undefined,
    credentials: CourierCredentialsMap | null,
    httpFetch?: CourierHttpFetch,
  ): Promise<CourierAreaDto[]>;
  verifyWebhookAndNormalize(input: {
    rawBody: Buffer;
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent;
}
