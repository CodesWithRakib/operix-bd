import { Inject, Injectable } from '@nestjs/common';
import { REALTIME_EVENTS, type CourierProviderCode, type ShipmentDto } from '@operix/contracts';
import { and, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  courierAccounts,
  courierProviders,
  orders,
  shipmentEvents,
  shipments,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CourierRegistryService } from './courier-registry.service.js';
import { CourierService } from './courier.service.js';

@Injectable()
export class ReconciliationService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(CourierRegistryService) private readonly registry: CourierRegistryService,
    @Inject(CourierService) private readonly courierService: CourierService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  async reconcileShipment(input: {
    principal?: AuthenticatedPrincipal;
    tenantId: string;
    shipmentId: string;
    ipAddress: string | null;
  }): Promise<ShipmentDto> {
    const context = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          shipment: shipments,
          orderNumber: orders.orderNumber,
          orderAssigned: orders.assignedUserId,
          orderCreatedBy: orders.createdBy,
          providerCode: courierProviders.code,
          encryptedCredentials: courierAccounts.encryptedCredentials,
        })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
        .leftJoin(courierAccounts, eq(courierAccounts.id, shipments.courierAccountId))
        .where(and(eq(shipments.tenantId, input.tenantId), eq(shipments.id, input.shipmentId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Shipment not found.');
      }

      if (input.principal) {
        const scope = input.principal.effectivePermissions.get('courier.shipments.book');
        if (!scope) {
          throw new DomainException('PERMISSION_DENIED', 'Missing permission courier.shipments.book.');
        }
        if (scope === 'ASSIGNED' && row.orderAssigned !== input.principal.userId) {
          throw new DomainException(
            'PERMISSION_DENIED',
            'Assigned scope denies reconciliation for orders not assigned to you.',
          );
        }
        if (scope === 'OWN' && row.orderCreatedBy !== input.principal.userId) {
          throw new DomainException(
            'PERMISSION_DENIED',
            'Own scope denies reconciliation for orders created by other users.',
          );
        }
      }

      if (row.shipment.status !== 'UNKNOWN' && !row.shipment.reconciliationRequired) {
        return {
          alreadyResolved: true as const,
          dto: await this.courierService.loadShipmentDtoInTx(tx, input.tenantId, row.shipment.id),
        };
      }

      return {
        alreadyResolved: false as const,
        shipment: row.shipment,
        orderNumber: row.orderNumber,
        providerCode: row.providerCode as CourierProviderCode,
        credentials: this.courierService.decodeAccountCredentials(row.encryptedCredentials),
      };
    });

    if (context.alreadyResolved) {
      return context.dto;
    }

    const adapter = this.registry.getAdapter(context.providerCode);
    const found = await adapter.findByInvoice(
      context.orderNumber,
      context.credentials,
      this.registry.getHttpFetcher(),
    );

    const updatedDto = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      if (found.found && found.externalShipmentId) {
        const resolvedStatus = found.status === 'UNKNOWN' ? 'BOOKED' : found.status;
        await this.courierService.applyShipmentStatusEventInTx(tx, {
          tenantId: input.tenantId,
          shipmentId: context.shipment.id,
          rawStatus: found.rawStatus ?? 'reconciled_booked',
          normalizedStatus: resolvedStatus,
          description: `Reconciled existing ${adapter.displayName} consignment ${found.externalShipmentId} via invoice ${context.orderNumber}`,
          occurredAt: new Date(),
          source: 'POLL',
          actorUserId: input.principal?.userId ?? null,
          externalShipmentId: found.externalShipmentId,
          trackingNumber: found.trackingNumber ?? found.externalShipmentId,
          clearReconciliation: true,
        });
      } else {
        await tx
          .update(shipments)
          .set({
            status: 'CANCELLED',
            reconciliationRequired: false,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(shipments.id, context.shipment.id));

        await tx.insert(shipmentEvents).values({
          tenantId: input.tenantId,
          shipmentId: context.shipment.id,
          rawStatus: 'not_found_on_provider',
          normalizedStatus: 'CANCELLED',
          description: `Confirmed invoice ${context.orderNumber} was not created on ${adapter.displayName}; cleared for clean re-booking.`,
          occurredAt: new Date(),
          source: 'POLL',
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal?.userId ?? null,
        actorType: input.principal ? 'USER' : 'SYSTEM_WORKER',
        action: 'courier.reconciled',
        entityType: 'shipment',
        entityId: context.shipment.id,
        afterData: {
          found: found.found,
          externalShipmentId: found.externalShipmentId,
          resolvedStatus: found.found ? (found.status === 'UNKNOWN' ? 'BOOKED' : found.status) : 'CANCELLED',
        },
        ipAddress: input.ipAddress,
      });

      return this.courierService.loadShipmentDtoInTx(tx, input.tenantId, context.shipment.id);
    });

    await this.realtimeEmitter.emitToTenant(
      input.tenantId,
      REALTIME_EVENTS.COURIER_STATUS_CHANGED,
      { shipment: updatedDto },
    );

    return updatedDto;
  }
}
