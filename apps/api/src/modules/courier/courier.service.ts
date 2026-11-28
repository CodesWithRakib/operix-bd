import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  COURIER_BOOKING_LOCK_PREFIX,
  COURIER_BOOKING_LOCK_TTL_MS,
  COURIER_BOOKING_QUEUE,
} from '@operix/config';
import {
  isCourierProviderEnabled,
  normalizeBdPhone,
  normalizeCourierStatus,
  REALTIME_EVENTS,
  resolveOrderStatusFromShipment,
  type BulkBookShipmentsDto,
  type BulkPreflightRejectedItemDto,
  type BulkPreflightResultDto,
  type CancelShipmentDto,
  type ConnectionStatus,
  type CourierAccountDto,
  type CourierAreaDto,
  type CourierOwnershipType,
  type CourierPickupStoreDto,
  type CourierProviderCode,
  type CourierProviderDto,
  type CourierWebhookProvider,
  type CreateCourierAccountDto,
  type CreatePickupStoreDto,
  type CreateShipmentDto,
  type OrderStatus,
  type PermissionKey,
  type RecordShipmentManualEventDto,
  type ShipmentDto,
  type ShipmentEventDto,
  type ShipmentEventSource,
  type ShipmentsQueryDto,
  type ShipmentStatus,
  type ShipmentTrackingDto,
  type ShipmentTrackingQueryDto,
  type UpdateCourierAccountDto,
} from '@operix/contracts';
import { Queue } from 'bullmq';
import { and, asc, desc, eq, ilike, inArray, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  courierAccounts,
  courierPickupStores,
  courierProviders,
  customers,
  orders,
  orderStatusHistory,
  securityEvents,
  shipmentEvents,
  shipments,
  webhookEvents,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import {
  CourierAmbiguousError,
  CourierAuthError,
  type CourierCredentialsMap,
  CourierRejectedError,
} from '../../integrations/couriers/courier-provider.interface.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CourierRegistryService } from './courier-registry.service.js';

function maskCredentialValue(val: string): string {
  const trimmed = val.trim();
  if (trimmed.length <= 4) {
    return '••••';
  }
  return `••••${trimmed.slice(-4)}`;
}

function buildCredentialHints(credentials: CourierCredentialsMap | null): Record<string, string> {
  if (!credentials) {
    return {};
  }
  const hints: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials)) {
    if (typeof value === 'string' && value.trim().length > 0 && key !== 'baseUrl') {
      hints[key] = maskCredentialValue(value);
    } else if (key === 'baseUrl' && value.trim().length > 0) {
      hints[key] = value.trim();
    }
  }
  return hints;
}

@Injectable()
export class CourierService implements OnModuleDestroy {
  private readonly bookingQueue: Queue;

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(ApiEnvService) envService: ApiEnvService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(CourierRegistryService) private readonly registry: CourierRegistryService,
  ) {
    this.bookingQueue = new Queue(COURIER_BOOKING_QUEUE, {
      connection: {
        url: envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    this.bookingQueue.on('error', () => {
      // Best-effort queuing handles offline Redis gracefully
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.bookingQueue.close();
    } catch {
      // Ignore cleanup errors
    }
  }

  private getScope(principal: AuthenticatedPrincipal, permKey: PermissionKey) {
    return principal.effectivePermissions.get(permKey) ?? null;
  }

  private assertOrderScopeAccess(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
    orderRow: { assignedUserId: string | null; createdBy: string },
  ): void {
    const scope = this.getScope(principal, permKey);
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', `Missing permission ${permKey}.`);
    }
    if (scope === 'ASSIGNED' && orderRow.assignedUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Assigned scope denies access to orders not assigned to you.',
      );
    }
    if (scope === 'OWN' && orderRow.createdBy !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Own scope denies access to orders created by other users.',
      );
    }
  }

  decodeAccountCredentials(encrypted: string | null): CourierCredentialsMap | null {
    if (!encrypted) {
      return null;
    }
    try {
      const parsed = JSON.parse(this.aes.decrypt(encrypted, 'credentials')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as CourierCredentialsMap;
      }
      return null;
    } catch {
      return null;
    }
  }

  private mapPickupStore(row: typeof courierPickupStores.$inferSelect): CourierPickupStoreDto {
    return {
      id: row.id,
      courierAccountId: row.courierAccountId,
      externalStoreId: row.externalStoreId,
      storeName: row.storeName,
      address: row.address,
      isDefault: row.isDefault,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapAccount(
    account: typeof courierAccounts.$inferSelect,
    provider: typeof courierProviders.$inferSelect,
    stores: Array<typeof courierPickupStores.$inferSelect>,
  ): CourierAccountDto {
    const decrypted = this.decodeAccountCredentials(account.encryptedCredentials);
    return {
      id: account.id,
      tenantId: account.tenantId,
      providerId: provider.id,
      providerCode: provider.code as CourierProviderCode,
      providerName: provider.name,
      accountLabel: account.accountLabel,
      ownershipType: account.ownershipType as CourierOwnershipType,
      hasCredentials: Boolean(decrypted && Object.keys(decrypted).length > 0),
      credentialHints: buildCredentialHints(decrypted),
      status: account.status as ConnectionStatus,
      isDefault: account.isDefault,
      pickupStores: stores.map((s) => this.mapPickupStore(s)),
      createdAt: account.createdAt.toISOString(),
      updatedAt: account.updatedAt.toISOString(),
    };
  }

  private mapShipmentRow(row: {
    shipment: typeof shipments.$inferSelect;
    orderNumber: string;
    orderStatus: string;
    shippingSnapshot: { recipientName: string; phoneMasked: string; district: string; area: string };
    customerName: string;
    providerCode: string;
    providerName: string;
    accountLabel: string | null;
  }): ShipmentDto {
    return {
      id: row.shipment.id,
      tenantId: row.shipment.tenantId,
      orderId: row.shipment.orderId,
      orderNumber: row.orderNumber,
      orderStatus: row.orderStatus as OrderStatus,
      customerName: row.customerName,
      recipientPhone: row.shippingSnapshot.phoneMasked ?? null,
      recipientDistrict: row.shippingSnapshot.district,
      recipientArea: row.shippingSnapshot.area,
      courierProviderId: row.shipment.courierProviderId,
      providerCode: row.providerCode as CourierProviderCode,
      providerName: row.providerName,
      courierAccountId: row.shipment.courierAccountId,
      accountLabel: row.accountLabel,
      externalShipmentId: row.shipment.externalShipmentId,
      trackingNumber: row.shipment.trackingNumber,
      idempotencyKey: row.shipment.idempotencyKey,
      status: row.shipment.status as ShipmentStatus,
      codAmountMinor: row.shipment.codAmountMinor,
      deliveryFeeMinor: row.shipment.deliveryFeeMinor,
      reconciliationRequired: row.shipment.reconciliationRequired,
      lastSyncedAt: row.shipment.lastSyncedAt?.toISOString() ?? null,
      createdBy: row.shipment.createdBy,
      createdAt: row.shipment.createdAt.toISOString(),
      updatedAt: row.shipment.updatedAt.toISOString(),
    };
  }

  async loadShipmentDtoInTx(tx: OperixTx, tenantId: string, shipmentId: string): Promise<ShipmentDto> {
    const [row] = await tx
      .select({
        shipment: shipments,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        shippingSnapshot: orders.shippingAddressSnapshot,
        customerName: customers.displayName,
        providerCode: courierProviders.code,
        providerName: courierProviders.name,
        accountLabel: courierAccounts.accountLabel,
      })
      .from(shipments)
      .innerJoin(orders, eq(orders.id, shipments.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
      .leftJoin(courierAccounts, eq(courierAccounts.id, shipments.courierAccountId))
      .where(and(eq(shipments.tenantId, tenantId), eq(shipments.id, shipmentId)))
      .limit(1);

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Shipment not found.');
    }
    return this.mapShipmentRow(row);
  }

  async listProviders(): Promise<CourierProviderDto[]> {
    const rows = await this.tenantDb.withSystemBypass((tx) =>
      tx.select().from(courierProviders).orderBy(asc(courierProviders.code)),
    );
    return rows.map((r) => ({
      id: r.id,
      code: r.code as CourierProviderCode,
      name: r.name,
      supportsApiBooking: r.supportsApiBooking,
      supportsWebhooks: r.supportsWebhooks,
      isActive: r.isActive,
      featureEnabled: isCourierProviderEnabled(r.code),
    }));
  }

  async listAccounts(tenantId: string): Promise<CourierAccountDto[]> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select({
          account: courierAccounts,
          provider: courierProviders,
        })
        .from(courierAccounts)
        .innerJoin(courierProviders, eq(courierProviders.id, courierAccounts.providerId))
        .where(eq(courierAccounts.tenantId, tenantId))
        .orderBy(desc(courierAccounts.isDefault), asc(courierAccounts.createdAt));

      const accountIds = rows.map((r) => r.account.id);
      const stores =
        accountIds.length > 0
          ? await tx
              .select()
              .from(courierPickupStores)
              .where(
                and(
                  eq(courierPickupStores.tenantId, tenantId),
                  inArray(courierPickupStores.courierAccountId, accountIds),
                ),
              )
              .orderBy(desc(courierPickupStores.isDefault), asc(courierPickupStores.createdAt))
          : [];

      const storesByAcc = new Map<string, Array<typeof courierPickupStores.$inferSelect>>();
      for (const s of stores) {
        const list = storesByAcc.get(s.courierAccountId) ?? [];
        list.push(s);
        storesByAcc.set(s.courierAccountId, list);
      }

      return rows.map((r) =>
        this.mapAccount(r.account, r.provider, storesByAcc.get(r.account.id) ?? []),
      );
    });
  }

  async saveAccount(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateCourierAccountDto;
    ipAddress: string | null;
  }): Promise<CourierAccountDto> {
    if (!isCourierProviderEnabled(input.dto.providerCode)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Courier provider ${input.dto.providerCode} is not currently available.`,
      );
    }
    const adapter = this.registry.getAdapter(input.dto.providerCode);
    const hasCreds = Object.keys(input.dto.credentials).length > 0;
    let status: ConnectionStatus = 'ACTIVE';
    if (input.dto.providerCode !== 'MANUAL') {
      if (input.dto.ownershipType === 'OPERIX_OWNED') {
        if (!adapter.isConfigured(hasCreds ? input.dto.credentials : null)) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Platform ${input.dto.providerCode} credentials are not configured in environment.`,
          );
        }
      } else {
        const validation = await adapter.validateCredentials(input.dto.credentials);
        if (!validation.valid) {
          throw new DomainException(
            'VALIDATION_ERROR',
            validation.reason ?? `Invalid credentials for ${input.dto.providerCode}.`,
          );
        }
      }
    } else if (!hasCreds) {
      status = 'ACTIVE';
    }

    const encryptedCredentials = hasCreds
      ? this.aes.encrypt(JSON.stringify(input.dto.credentials), 'credentials')
      : null;

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [provider] = await tx
        .select()
        .from(courierProviders)
        .where(eq(courierProviders.code, input.dto.providerCode))
        .limit(1);

      if (!provider) {
        throw new DomainException(
          'RESOURCE_NOT_FOUND',
          `Courier provider ${input.dto.providerCode} is not configured in catalog.`,
        );
      }

      if (input.dto.isDefault) {
        await tx
          .update(courierAccounts)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(courierAccounts.tenantId, input.tenantId));
      }

      const [account] = await tx
        .insert(courierAccounts)
        .values({
          tenantId: input.tenantId,
          providerId: provider.id,
          accountLabel: input.dto.accountLabel,
          ownershipType: input.dto.ownershipType,
          encryptedCredentials,
          status,
          isDefault: input.dto.isDefault,
        })
        .returning();

      if (!account) {
        throw new Error('Failed to create courier account');
      }

      const stores: Array<typeof courierPickupStores.$inferSelect> = [];
      if (input.dto.pickupStore) {
        const [store] = await tx
          .insert(courierPickupStores)
          .values({
            tenantId: input.tenantId,
            courierAccountId: account.id,
            externalStoreId: input.dto.pickupStore.externalStoreId,
            storeName: input.dto.pickupStore.storeName,
            address: input.dto.pickupStore.address,
            isDefault: true,
          })
          .returning();
        if (store) {
          stores.push(store);
        }
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.account_saved',
        entityType: 'courier_account',
        entityId: account.id,
        afterData: {
          providerCode: input.dto.providerCode,
          accountLabel: input.dto.accountLabel,
          ownershipType: input.dto.ownershipType,
          hasCredentials: Boolean(encryptedCredentials),
        },
        ipAddress: input.ipAddress,
      });

      return this.mapAccount(account, provider, stores);
    });
  }

  async updateAccount(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    accountId: string;
    dto: UpdateCourierAccountDto;
    ipAddress: string | null;
  }): Promise<CourierAccountDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          account: courierAccounts,
          provider: courierProviders,
        })
        .from(courierAccounts)
        .innerJoin(courierProviders, eq(courierProviders.id, courierAccounts.providerId))
        .where(
          and(
            eq(courierAccounts.tenantId, input.tenantId),
            eq(courierAccounts.id, input.accountId),
          ),
        )
        .for('update');

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Courier account not found.');
      }

      let encryptedCredentials = row.account.encryptedCredentials;
      if (input.dto.credentials) {
        const effectiveOwnership = input.dto.ownershipType ?? row.account.ownershipType;
        const hasUpdateCreds = Object.keys(input.dto.credentials).length > 0;
        const adapter = this.registry.getAdapter(row.provider.code as CourierProviderCode);
        if (effectiveOwnership === 'OPERIX_OWNED') {
          if (!adapter.isConfigured(hasUpdateCreds ? input.dto.credentials : null)) {
            throw new DomainException(
              'VALIDATION_ERROR',
              `Platform ${row.provider.code} credentials are not configured in environment.`,
            );
          }
          encryptedCredentials = hasUpdateCreds
            ? this.aes.encrypt(JSON.stringify(input.dto.credentials), 'credentials')
            : null;
        } else {
          const validation = await adapter.validateCredentials(input.dto.credentials);
          if (!validation.valid) {
            throw new DomainException(
              'VALIDATION_ERROR',
              validation.reason ?? 'Invalid courier credentials.',
            );
          }
          encryptedCredentials = this.aes.encrypt(JSON.stringify(input.dto.credentials), 'credentials');
        }
      }

      if (input.dto.isDefault) {
        await tx
          .update(courierAccounts)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(courierAccounts.tenantId, input.tenantId));
      }

      const [updated] = await tx
        .update(courierAccounts)
        .set({
          ...(input.dto.accountLabel !== undefined ? { accountLabel: input.dto.accountLabel } : {}),
          ...(input.dto.ownershipType !== undefined ? { ownershipType: input.dto.ownershipType } : {}),
          ...(input.dto.status !== undefined ? { status: input.dto.status } : {}),
          ...(input.dto.isDefault !== undefined ? { isDefault: input.dto.isDefault } : {}),
          encryptedCredentials,
          updatedAt: new Date(),
        })
        .where(eq(courierAccounts.id, row.account.id))
        .returning();

      const stores = await tx
        .select()
        .from(courierPickupStores)
        .where(
          and(
            eq(courierPickupStores.tenantId, input.tenantId),
            eq(courierPickupStores.courierAccountId, row.account.id),
          ),
        );

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.account_saved',
        entityType: 'courier_account',
        entityId: row.account.id,
        afterData: {
          providerCode: row.provider.code,
          status: updated?.status ?? row.account.status,
          credentialsUpdated: Boolean(input.dto.credentials),
        },
        ipAddress: input.ipAddress,
      });

      return this.mapAccount(updated ?? row.account, row.provider, stores);
    });
  }

  async addPickupStore(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    accountId: string;
    dto: CreatePickupStoreDto;
    ipAddress: string | null;
  }): Promise<CourierPickupStoreDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [account] = await tx
        .select()
        .from(courierAccounts)
        .where(
          and(
            eq(courierAccounts.tenantId, input.tenantId),
            eq(courierAccounts.id, input.accountId),
          ),
        )
        .limit(1);

      if (!account) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Courier account not found.');
      }

      if (input.dto.isDefault) {
        await tx
          .update(courierPickupStores)
          .set({ isDefault: false })
          .where(
            and(
              eq(courierPickupStores.tenantId, input.tenantId),
              eq(courierPickupStores.courierAccountId, account.id),
            ),
          );
      }

      const [store] = await tx
        .insert(courierPickupStores)
        .values({
          tenantId: input.tenantId,
          courierAccountId: account.id,
          externalStoreId: input.dto.externalStoreId,
          storeName: input.dto.storeName,
          address: input.dto.address,
          isDefault: input.dto.isDefault,
        })
        .returning();

      if (!store) {
        throw new Error('Failed inserting pickup store');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.account_saved',
        entityType: 'courier_pickup_store',
        entityId: store.id,
        afterData: { accountId: account.id, externalStoreId: store.externalStoreId },
        ipAddress: input.ipAddress,
      });

      return this.mapPickupStore(store);
    });
  }

  async listAreas(input: {
    tenantId: string;
    accountId: string;
    search?: string;
  }): Promise<CourierAreaDto[]> {
    const { providerCode, credentials } = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          account: courierAccounts,
          providerCode: courierProviders.code,
        })
        .from(courierAccounts)
        .innerJoin(courierProviders, eq(courierProviders.id, courierAccounts.providerId))
        .where(
          and(
            eq(courierAccounts.tenantId, input.tenantId),
            eq(courierAccounts.id, input.accountId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Courier account not found.');
      }
      return {
        providerCode: row.providerCode as CourierProviderCode,
        credentials: this.decodeAccountCredentials(row.account.encryptedCredentials),
      };
    });

    const adapter = this.registry.getAdapter(providerCode);
    return adapter.listAreas(input.search, credentials, this.registry.getHttpFetcher());
  }

  async listShipments(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: ShipmentsQueryDto,
  ): Promise<PaginatedResult<ShipmentDto>> {
    const scope = this.getScope(principal, 'courier.shipments.read');
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', 'Missing permission courier.shipments.read.');
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(shipments.tenantId, tenantId)];
      if (scope === 'ASSIGNED') {
        filters.push(eq(orders.assignedUserId, principal.userId));
      } else if (scope === 'OWN') {
        filters.push(eq(orders.createdBy, principal.userId));
      }
      if (query.status) {
        filters.push(eq(shipments.status, query.status));
      }
      if (query.boardTab === 'UNKNOWN') {
        filters.push(
          or(eq(shipments.status, 'UNKNOWN'), eq(shipments.reconciliationRequired, true))!,
        );
      } else if (query.boardTab === 'FAILED_RTO') {
        filters.push(
          inArray(shipments.status, ['FAILED_ATTEMPT', 'RTO_INITIATED', 'RETURNED', 'CANCELLED']),
        );
      } else if (query.boardTab === 'ACTIVE') {
        filters.push(eq(shipments.reconciliationRequired, false));
        filters.push(
          notInArray(shipments.status, [
            'UNKNOWN',
            'FAILED_ATTEMPT',
            'RTO_INITIATED',
            'RETURNED',
            'CANCELLED',
          ]),
        );
      }
      if (query.providerCode) {
        filters.push(eq(courierProviders.code, query.providerCode));
      }
      if (query.reconciliationRequired !== undefined) {
        filters.push(eq(shipments.reconciliationRequired, query.reconciliationRequired));
      }
      if (query.orderId) {
        filters.push(eq(shipments.orderId, query.orderId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(shipments.trackingNumber, pattern),
            ilike(orders.orderNumber, pattern),
            ilike(customers.displayName, pattern),
            ilike(courierProviders.name, pattern),
          )!,
        );
      }

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
        .where(and(...filters));

      const total = Number(countRow?.total ?? 0);
      const offset = (query.page - 1) * query.limit;

      const orderExprs = resolveSortOrder(
        {
          trackingNumber: shipments.trackingNumber,
          orderNumber: orders.orderNumber,
          providerName: courierProviders.name,
          status: shipments.status,
          codAmountMinor: shipments.codAmountMinor,
          updatedAt: shipments.updatedAt,
          createdAt: shipments.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(shipments.reconciliationRequired),
        desc(shipments.updatedAt),
      );

      const rows = await tx
        .select({
          shipment: shipments,
          orderNumber: orders.orderNumber,
          orderStatus: orders.status,
          shippingSnapshot: orders.shippingAddressSnapshot,
          customerName: customers.displayName,
          providerCode: courierProviders.code,
          providerName: courierProviders.name,
          accountLabel: courierAccounts.accountLabel,
        })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
        .leftJoin(courierAccounts, eq(courierAccounts.id, shipments.courierAccountId))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => this.mapShipmentRow(r)),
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

  async applyShipmentStatusEventInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      shipmentId: string;
      rawStatus: string;
      normalizedStatus: ShipmentStatus;
      description: string | null;
      occurredAt: Date;
      source: ShipmentEventSource;
      actorUserId: string | null;
      externalShipmentId?: string | null;
      trackingNumber?: string | null;
      clearReconciliation?: boolean;
    },
  ): Promise<{
    shipment: typeof shipments.$inferSelect;
    orderNumber: string;
    newOrderStatus: OrderStatus | null;
  }> {
    const [locked] = await tx
      .select()
      .from(shipments)
      .where(and(eq(shipments.tenantId, input.tenantId), eq(shipments.id, input.shipmentId)))
      .for('update');

    if (!locked) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Shipment not found.');
    }

    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, locked.orderId)))
      .for('update');

    if (!orderRow) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Linked order not found.');
    }

    const now = new Date();
    const [updatedShipment] = await tx
      .update(shipments)
      .set({
        status: input.normalizedStatus,
        ...(input.externalShipmentId ? { externalShipmentId: input.externalShipmentId } : {}),
        ...(input.trackingNumber ? { trackingNumber: input.trackingNumber } : {}),
        ...(input.clearReconciliation ? { reconciliationRequired: false } : {}),
        lastSyncedAt: now,
        updatedAt: now,
      })
      .where(eq(shipments.id, locked.id))
      .returning();

    await tx.insert(shipmentEvents).values({
      tenantId: input.tenantId,
      shipmentId: locked.id,
      rawStatus: input.rawStatus,
      normalizedStatus: input.normalizedStatus,
      description: input.description,
      occurredAt: input.occurredAt,
      source: input.source,
    });

    const targetOrderStatus = resolveOrderStatusFromShipment(input.normalizedStatus);
    const currentOrderStatus = orderRow.status as OrderStatus;
    let appliedOrderStatus: OrderStatus | null = null;

    if (
      targetOrderStatus &&
      targetOrderStatus !== currentOrderStatus &&
      orderRow.status !== 'RETURNED' &&
      orderRow.status !== 'CANCELLED'
    ) {
      const canApply =
        targetOrderStatus !== 'RETURNED' || currentOrderStatus !== 'DELIVERED' ? true : false;
      if (canApply) {
        appliedOrderStatus = targetOrderStatus;
        await tx
          .update(orders)
          .set({ status: targetOrderStatus, updatedAt: now })
          .where(eq(orders.id, orderRow.id));

        const actorId = input.actorUserId ?? orderRow.createdBy;
        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: orderRow.id,
          fromStatus: currentOrderStatus,
          toStatus: targetOrderStatus,
          changedBy: actorId,
          reason:
            input.description ??
            `Courier update: ${input.normalizedStatus} (${input.rawStatus})`,
        });

        await this.outboxService.writeInTx(tx, {
          tenantId: input.tenantId,
          aggregateType: 'order',
          aggregateId: orderRow.id,
          eventName: 'orders.status_changed',
          queueName: 'notifications',
          payload: {
            tenantId: input.tenantId,
            orderId: orderRow.id,
            orderNumber: orderRow.orderNumber,
            fromStatus: currentOrderStatus,
            toStatus: targetOrderStatus,
          },
        });
      }
    }

    if (input.normalizedStatus === 'RETURNED' && locked.status !== 'RETURNED') {
      await tx
        .update(customers)
        .set({
          rtoCount: sql`${customers.rtoCount} + 1`,
          updatedAt: now,
        })
        .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, orderRow.customerId)));
    }

    await this.outboxService.writeInTx(tx, {
      tenantId: input.tenantId,
      aggregateType: 'shipment',
      aggregateId: locked.id,
      eventName:
        input.normalizedStatus === 'FAILED_ATTEMPT' || input.normalizedStatus === 'RTO_INITIATED'
          ? REALTIME_EVENTS.COURIER_FAILED_DELIVERY
          : REALTIME_EVENTS.COURIER_STATUS_CHANGED,
      queueName: 'notifications',
      payload: {
        tenantId: input.tenantId,
        shipmentId: locked.id,
        orderId: orderRow.id,
        orderNumber: orderRow.orderNumber,
        status: input.normalizedStatus,
        rawStatus: input.rawStatus,
      },
    });

    return {
      shipment: updatedShipment ?? locked,
      orderNumber: orderRow.orderNumber,
      newOrderStatus: appliedOrderStatus,
    };
  }

  async bookSingle(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateShipmentDto;
    idempotencyKey?: string;
    ipAddress: string | null;
  }): Promise<ShipmentDto> {
    const lockKey = `${COURIER_BOOKING_LOCK_PREFIX}${input.dto.orderId}`;
    const lockToken = await this.redisService.acquireLock(lockKey, COURIER_BOOKING_LOCK_TTL_MS);
    if (!lockToken && (await this.redisService.ensureConnected())) {
      throw new DomainException(
        'DUPLICATE_RESOURCE',
        'A courier shipment booking is already in progress for this order.',
      );
    }

    try {
      // Phase 1: DB preflight & insert PENDING_BOOKING BEFORE external courier HTTP call
      const prepared = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
        const [orderRow] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.tenantId, input.tenantId), eq(orders.id, input.dto.orderId)))
          .for('update');

        if (!orderRow) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Order not found.');
        }

        this.assertOrderScopeAccess(input.principal, 'courier.shipments.book', orderRow);

        if (orderRow.status !== 'READY_TO_SHIP') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Order ${orderRow.orderNumber} is in status ${orderRow.status}; only READY_TO_SHIP orders can be booked with a courier.`,
          );
        }

        const [existingActive] = await tx
          .select({ id: shipments.id, status: shipments.status })
          .from(shipments)
          .where(
            and(
              eq(shipments.tenantId, input.tenantId),
              eq(shipments.orderId, orderRow.id),
              eq(shipments.shipmentDirection, 'OUTBOUND'),
              ne(shipments.status, 'CANCELLED'),
            ),
          )
          .limit(1);

        if (existingActive) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            `Order ${orderRow.orderNumber} already has an active outbound shipment (${existingActive.status}).`,
          );
        }

        const [accRow] = await tx
          .select({
            account: courierAccounts,
            provider: courierProviders,
          })
          .from(courierAccounts)
          .innerJoin(courierProviders, eq(courierProviders.id, courierAccounts.providerId))
          .where(
            and(
              eq(courierAccounts.tenantId, input.tenantId),
              eq(courierAccounts.id, input.dto.courierAccountId),
            ),
          )
          .limit(1);

        if (!accRow) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Courier account not found.');
        }

        let pickupStoreExternalId: string | null = null;
        if (input.dto.pickupStoreId) {
          const [store] = await tx
            .select({ externalStoreId: courierPickupStores.externalStoreId })
            .from(courierPickupStores)
            .where(
              and(
                eq(courierPickupStores.tenantId, input.tenantId),
                eq(courierPickupStores.courierAccountId, accRow.account.id),
                eq(courierPickupStores.id, input.dto.pickupStoreId),
              ),
            )
            .limit(1);
          if (!store) {
            throw new DomainException('RESOURCE_NOT_FOUND', 'Pickup store not found.');
          }
          pickupStoreExternalId = store.externalStoreId;
        } else {
          const [defaultStore] = await tx
            .select({ externalStoreId: courierPickupStores.externalStoreId })
            .from(courierPickupStores)
            .where(
              and(
                eq(courierPickupStores.tenantId, input.tenantId),
                eq(courierPickupStores.courierAccountId, accRow.account.id),
              ),
            )
            .orderBy(desc(courierPickupStores.isDefault))
            .limit(1);
          pickupStoreExternalId = defaultStore?.externalStoreId ?? null;
        }

        const snap = orderRow.shippingAddressSnapshot;
        const recipientPhone = this.aes.decrypt(snap.phoneEncrypted, 'pii');
        const recipientAddress = this.aes.decrypt(snap.addressLineEncrypted, 'pii');
        const codAmountMinor = input.dto.codAmountMinor ?? orderRow.codCollectibleMinor;
        const idempKey =
          input.idempotencyKey?.trim() || `book:${orderRow.id}:${randomUUID()}`;

        let pendingShipment: typeof shipments.$inferSelect | undefined;
        try {
          const [inserted] = await tx
            .insert(shipments)
            .values({
              tenantId: input.tenantId,
              orderId: orderRow.id,
              courierProviderId: accRow.provider.id,
              courierAccountId: accRow.account.id,
              shipmentDirection: 'OUTBOUND',
              idempotencyKey: idempKey,
              status: 'PENDING_BOOKING',
              codAmountMinor,
              reconciliationRequired: false,
              createdBy: input.principal.userId,
            })
            .returning();
          pendingShipment = inserted;
        } catch (err) {
          const code =
            err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
          if (code === '23505') {
            throw new DomainException(
              'DUPLICATE_RESOURCE',
              `Order ${orderRow.orderNumber} already has an active outbound shipment.`,
            );
          }
          throw err;
        }

        if (!pendingShipment) {
          throw new Error('Failed inserting PENDING_BOOKING shipment');
        }

        return {
          shipmentId: pendingShipment.id,
          orderId: orderRow.id,
          orderNumber: orderRow.orderNumber,
          accountId: accRow.account.id,
          providerCode: accRow.provider.code as CourierProviderCode,
          credentials: this.decodeAccountCredentials(accRow.account.encryptedCredentials),
          recipientName: snap.recipientName,
          recipientPhone,
          recipientAddress,
          recipientDistrict: snap.district,
          recipientArea: snap.area,
          codAmountMinor,
          pickupStoreExternalId,
        };
      });

      // Phase 2: Invoke external CourierProvider outside DB transaction
      const adapter = this.registry.getAdapter(prepared.providerCode);
      const httpFetch = this.registry.getHttpFetcher();

      try {
        const result = await adapter.createShipment(
          {
            shipmentId: prepared.shipmentId,
            orderId: prepared.orderId,
            orderNumber: prepared.orderNumber,
            recipientName: prepared.recipientName,
            recipientPhone: prepared.recipientPhone,
            recipientAddress: prepared.recipientAddress,
            recipientDistrict: prepared.recipientDistrict,
            recipientArea: prepared.recipientArea,
            codAmountMinor: prepared.codAmountMinor,
            parcelWeightGrams: input.dto.parcelWeightGrams,
            pickupStoreExternalId: prepared.pickupStoreExternalId,
            notes: input.dto.notes ?? null,
          },
          prepared.credentials,
          httpFetch,
        );

        const dto = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
          await tx
            .update(shipments)
            .set({
              deliveryFeeMinor: result.deliveryFeeMinor,
            })
            .where(eq(shipments.id, prepared.shipmentId));

          await this.applyShipmentStatusEventInTx(tx, {
            tenantId: input.tenantId,
            shipmentId: prepared.shipmentId,
            rawStatus: result.rawStatus,
            normalizedStatus: result.status,
            description: `Booked via ${adapter.displayName} (Consignment ${result.externalShipmentId})`,
            occurredAt: new Date(),
            source: adapter.supportsApiBooking ? 'POLL' : 'MANUAL',
            actorUserId: input.principal.userId,
            externalShipmentId: result.externalShipmentId,
            trackingNumber: result.trackingNumber,
            clearReconciliation: true,
          });

          await this.auditService.record(tx, {
            tenantId: input.tenantId,
            actorUserId: input.principal.userId,
            actorType: 'USER',
            action: 'courier.shipment_booked',
            entityType: 'shipment',
            entityId: prepared.shipmentId,
            afterData: {
              orderId: prepared.orderId,
              providerCode: prepared.providerCode,
              externalShipmentId: result.externalShipmentId,
              trackingNumber: result.trackingNumber,
              status: result.status,
            },
            ipAddress: input.ipAddress,
          });

          return this.loadShipmentDtoInTx(tx, input.tenantId, prepared.shipmentId);
        });

        await this.realtimeEmitter.emitToTenant(
          input.tenantId,
          REALTIME_EVENTS.COURIER_STATUS_CHANGED,
          { shipment: dto },
        );
        return dto;
      } catch (err) {
        if (err instanceof CourierAmbiguousError) {
          const unknownDto = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
            await tx
              .update(shipments)
              .set({
                status: 'UNKNOWN',
                reconciliationRequired: true,
                lastSyncedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(shipments.id, prepared.shipmentId));

            await tx.insert(shipmentEvents).values({
              tenantId: input.tenantId,
              shipmentId: prepared.shipmentId,
              rawStatus: err.rawCode ?? 'timeout_unknown',
              normalizedStatus: 'UNKNOWN',
              description: err.message,
              occurredAt: new Date(),
              source: 'POLL',
            });

            await this.outboxService.writeInTx(tx, {
              tenantId: input.tenantId,
              aggregateType: 'shipment',
              aggregateId: prepared.shipmentId,
              eventName: REALTIME_EVENTS.COURIER_BOOKING_UNKNOWN,
              queueName: COURIER_BOOKING_QUEUE,
              payload: {
                tenantId: input.tenantId,
                shipmentId: prepared.shipmentId,
                orderId: prepared.orderId,
                orderNumber: prepared.orderNumber,
              },
            });

            await this.auditService.record(tx, {
              tenantId: input.tenantId,
              actorUserId: input.principal.userId,
              actorType: 'USER',
              action: 'courier.shipment_booked',
              entityType: 'shipment',
              entityId: prepared.shipmentId,
              afterData: {
                orderId: prepared.orderId,
                status: 'UNKNOWN',
                reconciliationRequired: true,
              },
              reason: err.message,
              ipAddress: input.ipAddress,
            });

            return this.loadShipmentDtoInTx(tx, input.tenantId, prepared.shipmentId);
          });

          await this.enqueueReconcileJob({
            tenantId: input.tenantId,
            shipmentId: prepared.shipmentId,
          });
          await this.realtimeEmitter.emitToTenant(
            input.tenantId,
            REALTIME_EVENTS.COURIER_BOOKING_UNKNOWN,
            { shipment: unknownDto },
          );
          return unknownDto;
        }

        // Definite auth or validation failure — release PENDING_BOOKING by marking CANCELLED
        await this.tenantDb.withTenant(input.tenantId, async (tx) => {
          await tx
            .update(shipments)
            .set({ status: 'CANCELLED', updatedAt: new Date() })
            .where(eq(shipments.id, prepared.shipmentId));

          if (err instanceof CourierAuthError) {
            await tx
              .update(courierAccounts)
              .set({ status: 'ERROR', updatedAt: new Date() })
              .where(eq(courierAccounts.id, prepared.accountId));
          }
        });

        if (err instanceof CourierAuthError) {
          throw new DomainException('CHANNEL_NOT_CONNECTED', err.message);
        }
        if (err instanceof CourierRejectedError) {
          throw new DomainException('VALIDATION_ERROR', err.message);
        }
        throw err;
      }
    } finally {
      if (lockToken) {
        await this.redisService.releaseLock(lockKey, lockToken);
      }
    }
  }

  private async enqueueReconcileJob(input: { tenantId: string; shipmentId: string }): Promise<void> {
    try {
      await this.bookingQueue.add('shipment.reconcile', input, {
        jobId: `reconcile-${input.shipmentId}-${Date.now()}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      });
    } catch {
      // Reconciliation remains visibly flagged via reconciliationRequired=true in DB
    }
  }

  async bulkBook(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: BulkBookShipmentsDto;
    ipAddress: string | null;
  }): Promise<BulkPreflightResultDto> {
    const batchId = randomUUID();
    const { acceptedOrderIds, rejected } = await this.tenantDb.withTenant(
      input.tenantId,
      async (tx) => {
        const [acc] = await tx
          .select({ id: courierAccounts.id })
          .from(courierAccounts)
          .where(
            and(
              eq(courierAccounts.tenantId, input.tenantId),
              eq(courierAccounts.id, input.dto.courierAccountId),
            ),
          )
          .limit(1);

        if (!acc) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Courier account not found.');
        }

        const uniqueOrderIds = Array.from(new Set(input.dto.orderIds));
        const orderRows = await tx
          .select()
          .from(orders)
          .where(
            and(eq(orders.tenantId, input.tenantId), inArray(orders.id, uniqueOrderIds)),
          );
        const orderMap = new Map(orderRows.map((o) => [o.id, o]));

        const activeShipments = await tx
          .select({ orderId: shipments.orderId, status: shipments.status })
          .from(shipments)
          .where(
            and(
              eq(shipments.tenantId, input.tenantId),
              inArray(shipments.orderId, uniqueOrderIds),
              eq(shipments.shipmentDirection, 'OUTBOUND'),
              ne(shipments.status, 'CANCELLED'),
            ),
          );
        const activeOrderSet = new Set(activeShipments.map((s) => s.orderId));

        const scope = this.getScope(input.principal, 'courier.shipments.book');
        const accepted: string[] = [];
        const rejectedList: BulkPreflightRejectedItemDto[] = [];

        for (const orderId of uniqueOrderIds) {
          const order = orderMap.get(orderId);
          if (!order) {
            rejectedList.push({ orderId, orderNumber: null, reason: 'Order not found.' });
            continue;
          }
          if (scope === 'ASSIGNED' && order.assignedUserId !== input.principal.userId) {
            rejectedList.push({
              orderId,
              orderNumber: order.orderNumber,
              reason: 'Order is outside your assigned scope.',
            });
            continue;
          }
          if (scope === 'OWN' && order.createdBy !== input.principal.userId) {
            rejectedList.push({
              orderId,
              orderNumber: order.orderNumber,
              reason: 'Order is outside your own scope.',
            });
            continue;
          }
          if (order.status !== 'READY_TO_SHIP') {
            rejectedList.push({
              orderId,
              orderNumber: order.orderNumber,
              reason: `Order status is ${order.status}; must be READY_TO_SHIP.`,
            });
            continue;
          }
          if (activeOrderSet.has(orderId)) {
            rejectedList.push({
              orderId,
              orderNumber: order.orderNumber,
              reason: 'Active outbound shipment already exists.',
            });
            continue;
          }

          try {
            const rawPhone = this.aes.decrypt(order.shippingAddressSnapshot.phoneEncrypted, 'pii');
            normalizeBdPhone(rawPhone);
            const addr = this.aes.decrypt(order.shippingAddressSnapshot.addressLineEncrypted, 'pii');
            if (addr.trim().length < 5 || !order.shippingAddressSnapshot.area.trim()) {
              rejectedList.push({
                orderId,
                orderNumber: order.orderNumber,
                reason: 'Incomplete shipping address or delivery area.',
              });
              continue;
            }
          } catch {
            rejectedList.push({
              orderId,
              orderNumber: order.orderNumber,
              reason: 'Invalid BD recipient phone number format.',
            });
            continue;
          }

          accepted.push(orderId);
        }

        if (!input.dto.dryRun) {
          await this.auditService.record(tx, {
            tenantId: input.tenantId,
            actorUserId: input.principal.userId,
            actorType: 'USER',
            action: 'courier.bulk_booked',
            entityType: 'shipment_batch',
            entityId: batchId,
            afterData: {
              acceptedCount: accepted.length,
              rejectedCount: rejectedList.length,
              courierAccountId: input.dto.courierAccountId,
            },
            ipAddress: input.ipAddress,
          });
        }

        return { acceptedOrderIds: accepted, rejected: rejectedList };
      },
    );

    let enqueuedCount = 0;
    if (!input.dto.dryRun && acceptedOrderIds.length > 0) {
      for (const orderId of acceptedOrderIds) {
        try {
          await this.bookingQueue.add(
            'shipment.book',
            {
              batchId,
              tenantId: input.tenantId,
              orderId,
              courierAccountId: input.dto.courierAccountId,
              pickupStoreId: input.dto.pickupStoreId ?? null,
              actorUserId: input.principal.userId,
            },
            {
              jobId: `bulk-${batchId}-${orderId}`,
              removeOnComplete: 200,
              removeOnFail: 200,
            },
          );
          enqueuedCount += 1;
        } catch {
          // Non-fatal when Redis offline
        }
      }
    }

    return {
      batchId,
      dryRun: input.dto.dryRun,
      acceptedOrderIds,
      rejected,
      enqueuedCount,
    };
  }

  async getTracking(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    shipmentId: string;
    query: ShipmentTrackingQueryDto;
  }): Promise<ShipmentTrackingDto> {
    const scope = this.getScope(input.principal, 'courier.shipments.read');
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', 'Missing permission courier.shipments.read.');
    }

    const base = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          shipment: shipments,
          orderAssigned: orders.assignedUserId,
          orderCreatedBy: orders.createdBy,
          providerCode: courierProviders.code,
          accountEncrypted: courierAccounts.encryptedCredentials,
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
      this.assertOrderScopeAccess(input.principal, 'courier.shipments.read', {
        assignedUserId: row.orderAssigned,
        createdBy: row.orderCreatedBy,
      });

      const events = await tx
        .select()
        .from(shipmentEvents)
        .where(
          and(
            eq(shipmentEvents.tenantId, input.tenantId),
            eq(shipmentEvents.shipmentId, row.shipment.id),
          ),
        )
        .orderBy(asc(shipmentEvents.occurredAt), asc(shipmentEvents.createdAt));

      const dto = await this.loadShipmentDtoInTx(tx, input.tenantId, row.shipment.id);
      return {
        shipmentRow: row.shipment,
        providerCode: row.providerCode as CourierProviderCode,
        credentials: this.decodeAccountCredentials(row.accountEncrypted),
        dto,
        events,
      };
    });

    if (
      input.query.refresh &&
      base.shipmentRow.externalShipmentId &&
      base.shipmentRow.status !== 'CANCELLED'
    ) {
      const adapter = this.registry.getAdapter(base.providerCode);
      if (adapter.supportsApiBooking) {
        try {
          const live = await adapter.fetchTracking(
            base.shipmentRow.externalShipmentId,
            base.credentials,
            this.registry.getHttpFetcher(),
          );
          if (live.normalizedStatus !== base.dto.status) {
            await this.tenantDb.withTenant(input.tenantId, async (tx) => {
              await this.applyShipmentStatusEventInTx(tx, {
                tenantId: input.tenantId,
                shipmentId: base.shipmentRow.id,
                rawStatus: live.rawStatus,
                normalizedStatus: live.normalizedStatus,
                description: live.description,
                occurredAt: live.occurredAt,
                source: 'POLL',
                actorUserId: input.principal.userId,
              });
            });
          }
          return this.tenantDb.withTenant(input.tenantId, async (tx) => {
            const refreshedDto = await this.loadShipmentDtoInTx(tx, input.tenantId, base.shipmentRow.id);
            const refreshedEvents = await tx
              .select()
              .from(shipmentEvents)
              .where(
                and(
                  eq(shipmentEvents.tenantId, input.tenantId),
                  eq(shipmentEvents.shipmentId, base.shipmentRow.id),
                ),
              )
              .orderBy(asc(shipmentEvents.occurredAt), asc(shipmentEvents.createdAt));
            return {
              shipment: refreshedDto,
              events: refreshedEvents.map((e) => this.mapEvent(e)),
            };
          });
        } catch {
          // Return stored tracking gracefully when external courier API is unreachable
        }
      }
    }

    return {
      shipment: base.dto,
      events: base.events.map((e) => this.mapEvent(e)),
    };
  }

  private mapEvent(e: typeof shipmentEvents.$inferSelect): ShipmentEventDto {
    return {
      id: e.id,
      shipmentId: e.shipmentId,
      rawStatus: e.rawStatus,
      normalizedStatus: e.normalizedStatus as ShipmentStatus,
      description: e.description,
      occurredAt: e.occurredAt.toISOString(),
      source: e.source as ShipmentEventSource,
      createdAt: e.createdAt.toISOString(),
    };
  }

  async recordManualEvent(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    shipmentId: string;
    dto: RecordShipmentManualEventDto;
    ipAddress: string | null;
  }): Promise<ShipmentTrackingDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          shipment: shipments,
          orderAssigned: orders.assignedUserId,
          orderCreatedBy: orders.createdBy,
        })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .where(and(eq(shipments.tenantId, input.tenantId), eq(shipments.id, input.shipmentId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Shipment not found.');
      }
      this.assertOrderScopeAccess(input.principal, 'courier.shipments.book', {
        assignedUserId: row.orderAssigned,
        createdBy: row.orderCreatedBy,
      });

      await this.applyShipmentStatusEventInTx(tx, {
        tenantId: input.tenantId,
        shipmentId: input.shipmentId,
        rawStatus: input.dto.rawStatus ?? input.dto.status.toLowerCase(),
        normalizedStatus: input.dto.status,
        description: input.dto.description ?? `Manual tracking update (${input.dto.status})`,
        occurredAt: new Date(),
        source: 'MANUAL',
        actorUserId: input.principal.userId,
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.shipment_booked',
        entityType: 'shipment',
        entityId: input.shipmentId,
        afterData: { manualStatus: input.dto.status },
        reason: input.dto.description ?? null,
        ipAddress: input.ipAddress,
      });
    });

    return this.getTracking({
      principal: input.principal,
      tenantId: input.tenantId,
      shipmentId: input.shipmentId,
      query: { refresh: false },
    });
  }

  async cancelShipment(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    shipmentId: string;
    dto: CancelShipmentDto;
    ipAddress: string | null;
  }): Promise<ShipmentDto> {
    const context = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          shipment: shipments,
          orderRow: orders,
          providerCode: courierProviders.code,
          encryptedCredentials: courierAccounts.encryptedCredentials,
        })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
        .leftJoin(courierAccounts, eq(courierAccounts.id, shipments.courierAccountId))
        .where(and(eq(shipments.tenantId, input.tenantId), eq(shipments.id, input.shipmentId)))
        .for('update');

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Shipment not found.');
      }
      this.assertOrderScopeAccess(input.principal, 'courier.shipments.cancel', row.orderRow);

      if (
        row.shipment.status === 'DELIVERED' ||
        row.shipment.status === 'RETURNED' ||
        row.shipment.status === 'CANCELLED'
      ) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot cancel shipment in terminal status ${row.shipment.status}.`,
        );
      }

      return {
        shipment: row.shipment,
        order: row.orderRow,
        providerCode: row.providerCode as CourierProviderCode,
        credentials: this.decodeAccountCredentials(row.encryptedCredentials),
      };
    });

    const isPrePickup =
      context.shipment.status === 'PENDING_BOOKING' ||
      context.shipment.status === 'BOOKED' ||
      context.shipment.status === 'UNKNOWN';

    const adapter = this.registry.getAdapter(context.providerCode);
    const cancelRes = await adapter.cancelShipment(
      context.shipment.externalShipmentId ?? context.shipment.trackingNumber ?? context.shipment.id,
      input.dto.reason,
      context.credentials,
      this.registry.getHttpFetcher(),
    );

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      if (isPrePickup || cancelRes.cancelled) {
        await this.applyShipmentStatusEventInTx(tx, {
          tenantId: input.tenantId,
          shipmentId: context.shipment.id,
          rawStatus: 'cancelled',
          normalizedStatus: 'CANCELLED',
          description: cancelRes.message,
          occurredAt: new Date(),
          source: 'MANUAL',
          actorUserId: input.principal.userId,
          clearReconciliation: true,
        });
      } else {
        // Post-pickup cancellation cannot safely auto-void; mark manual hub coordination & hold order
        await tx.insert(shipmentEvents).values({
          tenantId: input.tenantId,
          shipmentId: context.shipment.id,
          rawStatus: 'cancel_check_requested',
          normalizedStatus: context.shipment.status,
          description: cancelRes.message,
          occurredAt: new Date(),
          source: 'MANUAL',
        });

        await tx
          .update(orders)
          .set({ status: 'ON_HOLD', updatedAt: new Date() })
          .where(eq(orders.id, context.order.id));

        await tx.insert(orderStatusHistory).values({
          tenantId: input.tenantId,
          orderId: context.order.id,
          fromStatus: context.order.status,
          toStatus: 'ON_HOLD',
          changedBy: input.principal.userId,
          reason: `Manual courier cancellation check: ${input.dto.reason}`,
        });
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'courier.cancelled',
        entityType: 'shipment',
        entityId: context.shipment.id,
        afterData: {
          prePickup: isPrePickup,
          cancelled: isPrePickup || cancelRes.cancelled,
          manualCheckRequired: cancelRes.manualCheckRequired,
        },
        reason: input.dto.reason,
        ipAddress: input.ipAddress,
      });

      return this.loadShipmentDtoInTx(tx, input.tenantId, context.shipment.id);
    });
  }

  async ingestCourierWebhook(input: {
    provider: CourierWebhookProvider;
    rawBody: Buffer;
    headers: Record<string, string | undefined>;
    parsedBody: Record<string, unknown>;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<{
    received: boolean;
    deduplicated: boolean;
    shipmentId: string | null;
    normalizedStatus: ShipmentStatus | null;
  }> {
    const providerCode = input.provider.toUpperCase() as CourierProviderCode;
    const adapter = this.registry.getAdapter(providerCode);
    const provisional = adapter.verifyWebhookAndNormalize({
      rawBody: input.rawBody,
      headers: input.headers,
      body: input.parsedBody,
      credentials: null,
    });

    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const [providerRow] = await tx
        .select()
        .from(courierProviders)
        .where(eq(courierProviders.code, providerCode))
        .limit(1);

      if (!providerRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', `Courier provider ${providerCode} not found.`);
      }

      const matchConditions: SQL[] = [];
      if (provisional.externalShipmentId) {
        matchConditions.push(eq(shipments.externalShipmentId, provisional.externalShipmentId));
      }
      if (provisional.trackingNumber) {
        matchConditions.push(eq(shipments.trackingNumber, provisional.trackingNumber));
      }
      if (provisional.orderNumber) {
        matchConditions.push(eq(orders.orderNumber, provisional.orderNumber));
      }

      const [matched] =
        matchConditions.length > 0
          ? await tx
              .select({
                shipment: shipments,
                encryptedCredentials: courierAccounts.encryptedCredentials,
              })
              .from(shipments)
              .innerJoin(orders, eq(orders.id, shipments.orderId))
              .leftJoin(courierAccounts, eq(courierAccounts.id, shipments.courierAccountId))
              .where(and(eq(shipments.courierProviderId, providerRow.id), or(...matchConditions)))
              .orderBy(desc(shipments.createdAt))
              .limit(1)
          : [];

      const creds = this.decodeAccountCredentials(matched?.encryptedCredentials ?? null);
      const verified = adapter.verifyWebhookAndNormalize({
        rawBody: input.rawBody,
        headers: input.headers,
        body: input.parsedBody,
        credentials: creds,
      });

      // Accounts running on platform env keys store no secret but must still be verified.
      const hasAccountSecret =
        Boolean(
          creds?.webhookSecret?.trim() || creds?.secretKey?.trim() || creds?.clientSecret?.trim() || creds?.accessToken?.trim(),
        ) || Boolean(matched && adapter.usesPlatformCredentials?.(creds));

      if (hasAccountSecret && !verified.signatureValid) {
        await tx.insert(securityEvents).values({
          eventType: 'WEBHOOK_SIGNATURE_INVALID',
          severity: 'HIGH',
          tenantId: matched?.shipment.tenantId ?? null,
          details: {
            provider: providerCode,
            externalShipmentId: verified.externalShipmentId,
            trackingNumber: verified.trackingNumber,
          },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
        throw new DomainException(
          'PERMISSION_DENIED',
          `Invalid ${providerCode} webhook signature or token.`,
        );
      }

      const payloadHash = createHash('sha256').update(input.rawBody).digest('hex').slice(0, 12);
      const dedupId = verified.externalEventId || `cw:${payloadHash}`;

      const inserted = await tx
        .insert(webhookEvents)
        .values({
          provider: `courier:${input.provider}`,
          externalEventId: dedupId,
          tenantId: matched?.shipment.tenantId ?? null,
          signatureValid: verified.signatureValid || !hasAccountSecret,
          payloadSanitized: {
            provider: providerCode,
            rawStatus: verified.rawStatus,
            normalizedStatus: verified.normalizedStatus,
            externalShipmentId: verified.externalShipmentId,
            trackingNumber: verified.trackingNumber,
            orderNumber: verified.orderNumber,
          },
          status: matched ? 'PROCESSED' : 'IGNORED_DUPLICATE',
          processedAt: new Date(),
        })
        .onConflictDoNothing({
          target: [webhookEvents.provider, webhookEvents.externalEventId],
        })
        .returning({ id: webhookEvents.id });

      if (!inserted[0]) {
        return {
          received: true,
          deduplicated: true,
          shipmentId: matched?.shipment.id ?? null,
          normalizedStatus: verified.normalizedStatus,
          tenantId: matched?.shipment.tenantId ?? null,
        };
      }

      if (matched) {
        const canonicalStatus = normalizeCourierStatus(providerCode, verified.rawStatus);
        await this.applyShipmentStatusEventInTx(tx, {
          tenantId: matched.shipment.tenantId,
          shipmentId: matched.shipment.id,
          rawStatus: verified.rawStatus,
          normalizedStatus: canonicalStatus,
          description: verified.description ?? `${providerCode} webhook update`,
          occurredAt: verified.occurredAt,
          source: 'WEBHOOK',
          actorUserId: null,
          clearReconciliation: canonicalStatus !== 'UNKNOWN',
        });

        await this.auditService.record(tx, {
          tenantId: matched.shipment.tenantId,
          actorType: 'INTEGRATION_SERVICE',
          action: 'courier.webhook_ingested',
          entityType: 'shipment',
          entityId: matched.shipment.id,
          afterData: {
            provider: providerCode,
            rawStatus: verified.rawStatus,
            normalizedStatus: canonicalStatus,
          },
          ipAddress: input.ipAddress,
        });
      }

      return {
        received: true,
        deduplicated: false,
        shipmentId: matched?.shipment.id ?? null,
        normalizedStatus: verified.normalizedStatus,
        tenantId: matched?.shipment.tenantId ?? null,
      };
    });

    if (outcome.tenantId && outcome.shipmentId && !outcome.deduplicated) {
      await this.realtimeEmitter.emitToTenant(
        outcome.tenantId,
        REALTIME_EVENTS.COURIER_STATUS_CHANGED,
        {
          shipmentId: outcome.shipmentId,
          status: outcome.normalizedStatus,
        },
      );
    }

    return {
      received: outcome.received,
      deduplicated: outcome.deduplicated,
      shipmentId: outcome.shipmentId,
      normalizedStatus: outcome.normalizedStatus,
    };
  }
}
