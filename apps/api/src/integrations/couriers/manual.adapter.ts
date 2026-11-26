import { normalizeCourierStatus, type CourierAreaDto } from '@operix/contracts';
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

const BD_MANUAL_AREAS: CourierAreaDto[] = [
  { code: 'DHK-BAN', name: 'Banani', district: 'Dhaka', zoneId: 'DHK-N', areaId: 101 },
  { code: 'DHK-GUL', name: 'Gulshan', district: 'Dhaka', zoneId: 'DHK-N', areaId: 102 },
  { code: 'DHK-MIR', name: 'Mirpur 10', district: 'Dhaka', zoneId: 'DHK-NW', areaId: 103 },
  { code: 'DHK-DHA', name: 'Dhanmondi', district: 'Dhaka', zoneId: 'DHK-S', areaId: 104 },
  { code: 'DHK-UTT', name: 'Uttara', district: 'Dhaka', zoneId: 'DHK-N', areaId: 105 },
  { code: 'CTG-NAS', name: 'Nasirabad', district: 'Chattogram', zoneId: 'CTG-1', areaId: 201 },
  { code: 'SYL-ZIN', name: 'Zindabazar', district: 'Sylhet', zoneId: 'SYL-1', areaId: 301 },
];

export class ManualCourierAdapter implements CourierProviderAdapter {
  readonly code = 'MANUAL' as const;
  readonly displayName = 'Manual Courier / Rider';
  readonly supportsApiBooking = false;
  readonly supportsWebhooks = false;

  isConfigured(): boolean {
    return true;
  }

  async validateCredentials(): Promise<{ valid: boolean }> {
    return { valid: true };
  }

  async createShipment(input: CourierCreateShipmentInput): Promise<CourierCreateShipmentResult> {
    const suffix = input.shipmentId.replace(/-/g, '').slice(0, 8).toUpperCase();
    const tracking = `MAN-${input.orderNumber}-${suffix}`;
    return {
      externalShipmentId: tracking,
      trackingNumber: tracking,
      rawStatus: 'booked',
      status: 'BOOKED',
      deliveryFeeMinor: null,
      rawPayload: {
        mode: 'MANUAL',
        trackingNumber: tracking,
        orderNumber: input.orderNumber,
      },
    };
  }

  async findByInvoice(): Promise<CourierFindByInvoiceResult> {
    return {
      found: false,
      externalShipmentId: null,
      trackingNumber: null,
      rawStatus: null,
      status: 'UNKNOWN',
      rawPayload: { mode: 'MANUAL', found: false },
    };
  }

  async fetchTracking(): Promise<CourierTrackingResult> {
    return {
      rawStatus: 'booked',
      normalizedStatus: 'BOOKED',
      description: 'Managed manually via Operix Operations dispatch board.',
      occurredAt: new Date(),
      rawPayload: { mode: 'MANUAL' },
    };
  }

  async cancelShipment(_externalOrTrackingId: string, reason: string): Promise<CourierCancelResult> {
    return {
      cancelled: true,
      manualCheckRequired: false,
      message: `Manual shipment cancelled (${reason}).`,
    };
  }

  async listAreas(search?: string): Promise<CourierAreaDto[]> {
    const q = search?.trim().toLowerCase();
    if (!q) {
      return BD_MANUAL_AREAS;
    }
    return BD_MANUAL_AREAS.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.district.toLowerCase().includes(q) ||
        a.code.toLowerCase().includes(q),
    );
  }

  verifyWebhookAndNormalize(input: {
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const rawStatus = typeof input.body.status === 'string' ? input.body.status : 'booked';
    return {
      externalEventId:
        typeof input.body.eventId === 'string' ? input.body.eventId : `manual-${Date.now()}`,
      externalShipmentId:
        typeof input.body.consignmentId === 'string' ? input.body.consignmentId : null,
      trackingNumber:
        typeof input.body.trackingNumber === 'string' ? input.body.trackingNumber : null,
      orderNumber: typeof input.body.invoice === 'string' ? input.body.invoice : null,
      rawStatus,
      normalizedStatus: normalizeCourierStatus('MANUAL', rawStatus),
      description: typeof input.body.description === 'string' ? input.body.description : null,
      occurredAt: new Date(),
      signatureValid: false,
    };
  }
}
