import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { maskBdPhone, normalizeBdPhone } from '@operix/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { ApiEnvService } from '../../config/core-config.module.js';
import { AesGcmService } from '../../crypto/aes-gcm.service.js';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase04Reference } from './phase04-reference.seed.js';
import { seedPhase05Customers } from './phase05-customers.seed.js';
import { seedPhase09CatalogOrders } from './phase09-catalog-orders.seed.js';

export const COURIER_PROVIDER_SEEDS = [
  {
    code: 'STEADFAST',
    name: 'Steadfast Courier',
    supportsApiBooking: true,
    supportsWebhooks: true,
    isActive: true,
  },
  {
    code: 'PATHAO',
    name: 'Pathao Courier',
    supportsApiBooking: true,
    supportsWebhooks: true,
    isActive: true,
  },
  {
    code: 'REDX',
    name: 'RedX Logistics',
    supportsApiBooking: true,
    supportsWebhooks: true,
    isActive: true,
  },
  {
    code: 'PAPERFLY',
    name: 'Paperfly WINGS',
    supportsApiBooking: false,
    supportsWebhooks: false,
    isActive: false,
  },
  {
    code: 'MANUAL',
    name: 'Manual Courier / Rider',
    supportsApiBooking: false,
    supportsWebhooks: false,
    isActive: true,
  },
] as const;

export interface SeededPhase11Result {
  providerIdsByCode: Record<string, string>;
  courierAccountIds: string[];
  shipmentIds: string[];
  returnRequestIds: string[];
}

export async function seedPhase11CourierReturns(
  connectionString: string,
): Promise<SeededPhase11Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 11 seeds must never run in production');
  }

  await seedPhase04Reference(connectionString);
  const { tenantAId, execUserId, opsManagerUserId, clientOwnerUserId } =
    await seedDevAuthUsers(connectionString);
  const { seededCustomerIds } = await seedPhase05Customers(connectionString);
  await seedPhase09CatalogOrders(connectionString);

  const env = parseApiEnv(process.env);
  const aes = new AesGcmService({ env } as ApiEnvService);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const providerIdsByCode: Record<string, string> = {};
      for (const p of COURIER_PROVIDER_SEEDS) {
        const [existing] = await tx
          .select({ id: schema.courierProviders.id })
          .from(schema.courierProviders)
          .where(eq(schema.courierProviders.code, p.code))
          .limit(1);
        if (existing) {
          providerIdsByCode[p.code] = existing.id;
        } else {
          const [created] = await tx
            .insert(schema.courierProviders)
            .values(p)
            .returning({ id: schema.courierProviders.id });
          if (!created) throw new Error(`Failed seeding courier provider ${p.code}`);
          providerIdsByCode[p.code] = created.id;
        }
      }

      const existingAccounts = await tx
        .select({ id: schema.courierAccounts.id })
        .from(schema.courierAccounts)
        .where(eq(schema.courierAccounts.tenantId, tenantAId));

      if (existingAccounts.length > 0) {
        const existingShipments = await tx
          .select({ id: schema.shipments.id })
          .from(schema.shipments)
          .where(eq(schema.shipments.tenantId, tenantAId));
        const existingReturns = await tx
          .select({ id: schema.returnRequests.id })
          .from(schema.returnRequests)
          .where(eq(schema.returnRequests.tenantId, tenantAId));
        return {
          providerIdsByCode,
          courierAccountIds: existingAccounts.map((a) => a.id),
          shipmentIds: existingShipments.map((s) => s.id),
          returnRequestIds: existingReturns.map((r) => r.id),
        };
      }

      const manualProviderId = providerIdsByCode.MANUAL!;
      const steadfastProviderId = providerIdsByCode.STEADFAST!;

      const [manualAccount] = await tx
        .insert(schema.courierAccounts)
        .values({
          tenantId: tenantAId,
          providerId: manualProviderId,
          accountLabel: 'Operix Rider / Manual Express',
          ownershipType: 'OPERIX_OWNED',
          encryptedCredentials: null,
          status: 'ACTIVE',
          isDefault: true,
        })
        .returning({ id: schema.courierAccounts.id });

      const [steadfastAccount] = await tx
        .insert(schema.courierAccounts)
        .values({
          tenantId: tenantAId,
          providerId: steadfastProviderId,
          accountLabel: 'Dhaka Style Hub — Steadfast Merchant',
          ownershipType: 'CLIENT_OWNED',
          encryptedCredentials: aes.encrypt(
            JSON.stringify({
              apiKey: 'demo-steadfast-api-key-01',
              secretKey: 'demo-steadfast-secret-01',
              webhookSecret: 'demo-steadfast-webhook-01',
            }),
            'credentials',
          ),
          status: 'ACTIVE',
          isDefault: false,
        })
        .returning({ id: schema.courierAccounts.id });

      if (!manualAccount || !steadfastAccount) {
        throw new Error('Failed inserting dev courier accounts');
      }

      await tx.insert(schema.courierPickupStores).values({
        tenantId: tenantAId,
        courierAccountId: steadfastAccount.id,
        externalStoreId: 'DHAKA-BANANI-01',
        storeName: 'Dhaka Style Hub — Banani Dispatch Hub',
        address: 'House 24, Road 11, Banani, Dhaka 1213',
        isDefault: true,
      });

      const [variantMaroon] = await tx
        .select({ variant: schema.productVariants, productName: schema.products.name })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
        .where(
          and(
            eq(schema.productVariants.tenantId, tenantAId),
            eq(schema.productVariants.sku, 'JMD-MRN-STD'),
          ),
        )
        .limit(1);

      const [variantPunjabi] = await tx
        .select({ variant: schema.productVariants, productName: schema.products.name })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
        .where(
          and(
            eq(schema.productVariants.tenantId, tenantAId),
            eq(schema.productVariants.sku, 'PNJ-IVR-L'),
          ),
        )
        .limit(1);

      const farhanaId = seededCustomerIds[0];
      if (!variantMaroon || !variantPunjabi || !farhanaId) {
        throw new Error('Missing catalog variants or customers before Phase 11 seed');
      }

      const [tenantRow] = await tx
        .update(schema.tenants)
        .set({
          orderSeqCounter: sql`${schema.tenants.orderSeqCounter} + 2`,
          returnSeqCounter: sql`${schema.tenants.returnSeqCounter} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(schema.tenants.id, tenantAId))
        .returning({
          orderSeqCounter: schema.tenants.orderSeqCounter,
          returnSeqCounter: schema.tenants.returnSeqCounter,
        });

      if (!tenantRow) {
        throw new Error('Failed updating tenant sequence counters');
      }

      const year = new Date().getUTCFullYear();
      const readyOrderNumber = `OPX-${year}-${String(tenantRow.orderSeqCounter - 1).padStart(6, '0')}`;
      const deliveredOrderNumber = `OPX-${year}-${String(tenantRow.orderSeqCounter).padStart(6, '0')}`;
      const returnNumber = `RET-${year}-${String(tenantRow.returnSeqCounter).padStart(6, '0')}`;

      const phoneNorm = normalizeBdPhone('+8801712345678');
      const snapshot = {
        recipientName: 'Farhana Akter',
        phoneMasked: maskBdPhone(phoneNorm),
        phoneEncrypted: aes.encrypt(phoneNorm, 'pii'),
        district: 'Dhaka',
        area: 'Banani',
        addressLineEncrypted: aes.encrypt('House 24, Road 11, Block F, Banani', 'pii'),
      };

      const [readyOrder] = await tx
        .insert(schema.orders)
        .values({
          tenantId: tenantAId,
          orderNumber: readyOrderNumber,
          customerId: farhanaId,
          status: 'READY_TO_SHIP',
          paymentMethod: 'COD',
          subtotalMinor: 245000,
          discountMinor: 0,
          deliveryFeeMinor: 7000,
          totalMinor: 252000,
          codCollectibleMinor: 252000,
          currency: 'BDT',
          shippingAddressSnapshot: snapshot,
          assignedUserId: execUserId,
          notes: 'Ready for courier dispatch via Manual or Steadfast',
          createdBy: opsManagerUserId,
          confirmedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        })
        .returning();

      const [deliveredOrder] = await tx
        .insert(schema.orders)
        .values({
          tenantId: tenantAId,
          orderNumber: deliveredOrderNumber,
          customerId: farhanaId,
          status: 'DELIVERED',
          paymentMethod: 'PREPAID_MFS',
          subtotalMinor: 165000,
          discountMinor: 0,
          deliveryFeeMinor: 7000,
          totalMinor: 172000,
          codCollectibleMinor: 0,
          currency: 'BDT',
          shippingAddressSnapshot: snapshot,
          assignedUserId: execUserId,
          notes: 'Prepaid MFS parcel delivered successfully via Steadfast',
          createdBy: opsManagerUserId,
          confirmedAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
        })
        .returning();

      if (!readyOrder || !deliveredOrder) {
        throw new Error('Failed inserting Phase 11 seed orders');
      }

      await tx.insert(schema.orderItems).values({
        tenantId: tenantAId,
        orderId: readyOrder.id,
        productId: variantMaroon.variant.productId,
        variantId: variantMaroon.variant.id,
        productNameSnapshot: variantMaroon.productName,
        variantNameSnapshot: variantMaroon.variant.variantName,
        skuSnapshot: variantMaroon.variant.sku,
        unitPriceMinor: variantMaroon.variant.sellingPriceMinor,
        quantity: 1,
        lineTotalMinor: variantMaroon.variant.sellingPriceMinor,
      });

      const [deliveredItem] = await tx
        .insert(schema.orderItems)
        .values({
          tenantId: tenantAId,
          orderId: deliveredOrder.id,
          productId: variantPunjabi.variant.productId,
          variantId: variantPunjabi.variant.id,
          productNameSnapshot: variantPunjabi.productName,
          variantNameSnapshot: variantPunjabi.variant.variantName,
          skuSnapshot: variantPunjabi.variant.sku,
          unitPriceMinor: variantPunjabi.variant.sellingPriceMinor,
          quantity: 1,
          lineTotalMinor: variantPunjabi.variant.sellingPriceMinor,
        })
        .returning();

      if (!deliveredItem) {
        throw new Error('Failed inserting delivered item');
      }

      await tx.insert(schema.orderStatusHistory).values([
        {
          tenantId: tenantAId,
          orderId: readyOrder.id,
          fromStatus: 'CONFIRMED',
          toStatus: 'READY_TO_SHIP',
          changedBy: opsManagerUserId,
          reason: 'Ready for courier dispatch seed',
        },
        {
          tenantId: tenantAId,
          orderId: deliveredOrder.id,
          fromStatus: 'IN_TRANSIT',
          toStatus: 'DELIVERED',
          changedBy: execUserId,
          reason: 'Delivered by Steadfast courier seed',
        },
      ]);

      const [deliveredShipment] = await tx
        .insert(schema.shipments)
        .values({
          tenantId: tenantAId,
          orderId: deliveredOrder.id,
          courierProviderId: steadfastProviderId,
          courierAccountId: steadfastAccount.id,
          shipmentDirection: 'OUTBOUND',
          externalShipmentId: 'SF-CN-20260011',
          trackingNumber: 'SF-TRK-20260011',
          idempotencyKey: `seed-shipment-${deliveredOrder.id}`,
          status: 'DELIVERED',
          codAmountMinor: 0,
          deliveryFeeMinor: 7000,
          reconciliationRequired: false,
          lastSyncedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
          createdBy: execUserId,
        })
        .returning();

      if (!deliveredShipment) {
        throw new Error('Failed inserting seeded shipment');
      }

      await tx.insert(schema.shipmentEvents).values([
        {
          tenantId: tenantAId,
          shipmentId: deliveredShipment.id,
          rawStatus: 'in_review',
          normalizedStatus: 'BOOKED',
          description: 'Parcel created with Steadfast Dhaka hub',
          occurredAt: new Date(Date.now() - 36 * 60 * 60 * 1000),
          source: 'POLL',
        },
        {
          tenantId: tenantAId,
          shipmentId: deliveredShipment.id,
          rawStatus: 'delivered',
          normalizedStatus: 'DELIVERED',
          description: 'Handed over to recipient Farhana Akter in Banani',
          occurredAt: new Date(Date.now() - 6 * 60 * 60 * 1000),
          source: 'WEBHOOK',
        },
      ]);

      await tx.insert(schema.courierSettlements).values({
        tenantId: tenantAId,
        courierProviderId: steadfastProviderId,
        shipmentId: deliveredShipment.id,
        settlementReference: 'SF-STL-2026-0001',
        codCollectedMinor: 252000,
        courierFeeMinor: 11000,
        netPayoutMinor: 241000,
        settledAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        reconciledBy: opsManagerUserId,
      });

      const [retReq] = await tx
        .insert(schema.returnRequests)
        .values({
          tenantId: tenantAId,
          orderId: deliveredOrder.id,
          returnNumber,
          requestType: 'RETURN_REFUND',
          reasonCode: 'SIZE_FIT_MISMATCH',
          reasonDetails: 'Customer requested size exchange / refund on Punjabi fit.',
          status: 'REQUESTED',
          createdBy: execUserId,
        })
        .returning();

      if (!retReq) {
        throw new Error('Failed inserting seeded return request');
      }

      await tx.insert(schema.returnItems).values({
        tenantId: tenantAId,
        returnRequestId: retReq.id,
        orderItemId: deliveredItem.id,
        quantityRequested: 1,
        restockApproved: false,
      });

      // Also ensure client approval record exists so Seller Portal /portal/returns can review immediately
      await tx.insert(schema.clientApprovals).values({
        tenantId: tenantAId,
        approvalType: 'RETURN_REVIEW',
        entityType: 'return_request',
        entityId: retReq.id,
        requestedBy: clientOwnerUserId,
        status: 'PENDING',
        payloadSnapshot: {
          returnNumber,
          orderNumber: deliveredOrderNumber,
          reasonCode: 'SIZE_FIT_MISMATCH',
        },
      });

      return {
        providerIdsByCode,
        courierAccountIds: [manualAccount.id, steadfastAccount.id],
        shipmentIds: [deliveredShipment.id],
        returnRequestIds: [retReq.id],
      };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 11 data');
  }
  const res = await seedPhase11CourierReturns(url);
  console.log('Seeded Phase 11 courier & returns data:', res);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 11 seed failed:', err);
    process.exit(1);
  });
}
