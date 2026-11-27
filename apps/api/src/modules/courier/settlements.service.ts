import { Inject, Injectable } from '@nestjs/common';
import {
  computeSettlementNetPayoutMinor,
  type CourierProviderCode,
  type CourierSettlementDto,
  type CourierSettlementsQueryDto,
  type RecordSettlementDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  courierProviders,
  courierSettlements,
  orders,
  shipments,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class SettlementsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listSettlements(
    tenantId: string,
    query: CourierSettlementsQueryDto,
  ): Promise<PaginatedResult<CourierSettlementDto>> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(courierSettlements.tenantId, tenantId)];
      if (query.providerId) {
        filters.push(eq(courierSettlements.courierProviderId, query.providerId));
      }
      if (query.shipmentId) {
        filters.push(eq(courierSettlements.shipmentId, query.shipmentId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(courierSettlements.settlementReference, pattern),
            ilike(courierProviders.name, pattern),
            ilike(shipments.trackingNumber, pattern),
            ilike(orders.orderNumber, pattern),
          )!,
        );
      }

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(courierSettlements)
        .innerJoin(
          courierProviders,
          eq(courierProviders.id, courierSettlements.courierProviderId),
        )
        .leftJoin(shipments, eq(shipments.id, courierSettlements.shipmentId))
        .leftJoin(orders, eq(orders.id, shipments.orderId))
        .where(and(...filters));
      const total = Number(countRow?.total ?? 0);
      const offset = (query.page - 1) * query.limit;

      const orderExprs = resolveSortOrder(
        {
          settledAt: courierSettlements.settledAt,
          createdAt: courierSettlements.createdAt,
          codCollectedMinor: courierSettlements.codCollectedMinor,
          courierFeeMinor: courierSettlements.courierFeeMinor,
          netPayoutMinor: courierSettlements.netPayoutMinor,
          providerName: courierProviders.name,
          settlementReference: courierSettlements.settlementReference,
        },
        query.sortBy,
        query.sortOrder,
        desc(courierSettlements.settledAt),
        desc(courierSettlements.createdAt),
      );

      const rows = await tx
        .select({
          settlement: courierSettlements,
          providerCode: courierProviders.code,
          providerName: courierProviders.name,
          trackingNumber: shipments.trackingNumber,
          orderNumber: orders.orderNumber,
          reconciledByName: users.fullName,
        })
        .from(courierSettlements)
        .innerJoin(
          courierProviders,
          eq(courierProviders.id, courierSettlements.courierProviderId),
        )
        .leftJoin(shipments, eq(shipments.id, courierSettlements.shipmentId))
        .leftJoin(orders, eq(orders.id, shipments.orderId))
        .leftJoin(users, eq(users.id, courierSettlements.reconciledBy))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.settlement.id,
          tenantId: r.settlement.tenantId,
          courierProviderId: r.settlement.courierProviderId,
          providerCode: r.providerCode as CourierProviderCode,
          providerName: r.providerName,
          shipmentId: r.settlement.shipmentId,
          orderNumber: r.orderNumber ?? null,
          trackingNumber: r.trackingNumber ?? null,
          settlementReference: r.settlement.settlementReference,
          codCollectedMinor: r.settlement.codCollectedMinor,
          courierFeeMinor: r.settlement.courierFeeMinor,
          netPayoutMinor: r.settlement.netPayoutMinor,
          settledAt: r.settlement.settledAt.toISOString(),
          reconciledBy: r.settlement.reconciledBy,
          reconciledByName: r.reconciledByName ?? null,
          createdAt: r.settlement.createdAt.toISOString(),
        })),
        {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      );
    });
  }

  async recordSettlement(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: RecordSettlementDto;
    ipAddress: string | null;
  }): Promise<CourierSettlementDto> {
    const netPayoutMinor = computeSettlementNetPayoutMinor(
      input.dto.codCollectedMinor,
      input.dto.courierFeeMinor,
    );

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [provider] = await tx
        .select()
        .from(courierProviders)
        .where(eq(courierProviders.id, input.dto.courierProviderId))
        .limit(1);

      if (!provider) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Courier provider not found.');
      }

      let linkedOrderNumber: string | null = null;
      let linkedTrackingNumber: string | null = null;
      if (input.dto.shipmentId) {
        const [ship] = await tx
          .select({
            trackingNumber: shipments.trackingNumber,
            orderNumber: orders.orderNumber,
          })
          .from(shipments)
          .innerJoin(orders, eq(orders.id, shipments.orderId))
          .where(
            and(
              eq(shipments.tenantId, input.tenantId),
              eq(shipments.id, input.dto.shipmentId),
            ),
          )
          .limit(1);

        if (!ship) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Linked shipment not found.');
        }
        linkedOrderNumber = ship.orderNumber;
        linkedTrackingNumber = ship.trackingNumber;
      }

      let inserted: typeof courierSettlements.$inferSelect | undefined;
      try {
        const [row] = await tx
          .insert(courierSettlements)
          .values({
            tenantId: input.tenantId,
            courierProviderId: provider.id,
            shipmentId: input.dto.shipmentId ?? null,
            settlementReference: input.dto.settlementReference,
            codCollectedMinor: input.dto.codCollectedMinor,
            courierFeeMinor: input.dto.courierFeeMinor,
            netPayoutMinor,
            settledAt: new Date(input.dto.settledAt),
            reconciledBy: input.principal.userId,
          })
          .returning();
        inserted = row;
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
        if (code === '23505') {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            `Settlement reference ${input.dto.settlementReference} has already been recorded for ${provider.name}.`,
          );
        }
        throw err;
      }

      if (!inserted) {
        throw new Error('Failed inserting courier settlement');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.settlement_recorded',
        entityType: 'courier_settlement',
        entityId: inserted.id,
        afterData: {
          providerCode: provider.code,
          settlementReference: inserted.settlementReference,
          codCollectedMinor: inserted.codCollectedMinor,
          courierFeeMinor: inserted.courierFeeMinor,
          netPayoutMinor: inserted.netPayoutMinor,
        },
        ipAddress: input.ipAddress,
      });

      return {
        id: inserted.id,
        tenantId: inserted.tenantId,
        courierProviderId: inserted.courierProviderId,
        providerCode: provider.code as CourierProviderCode,
        providerName: provider.name,
        shipmentId: inserted.shipmentId,
        orderNumber: linkedOrderNumber,
        trackingNumber: linkedTrackingNumber,
        settlementReference: inserted.settlementReference,
        codCollectedMinor: inserted.codCollectedMinor,
        courierFeeMinor: inserted.courierFeeMinor,
        netPayoutMinor: inserted.netPayoutMinor,
        settledAt: inserted.settledAt.toISOString(),
        reconciledBy: inserted.reconciledBy,
        reconciledByName: input.principal.fullName,
        createdAt: inserted.createdAt.toISOString(),
      };
    });
  }
}
