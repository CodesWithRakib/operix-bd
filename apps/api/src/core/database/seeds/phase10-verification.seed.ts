import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import {
  formatBdtMinor,
  maskBdPhone,
  normalizeBdPhone,
  type AdvisoryRiskFlagDto,
} from '@operix/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AesGcmService } from '../../crypto/aes-gcm.service.js';
import { BlindIndexService } from '../../crypto/blind-index.service.js';
import type { ApiEnvService } from '../../config/core-config.module.js';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase05Customers } from './phase05-customers.seed.js';
import { seedPhase09CatalogOrders } from './phase09-catalog-orders.seed.js';

export async function seedPhase10Verification(connectionString: string): Promise<{
  verificationTaskIds: string[];
  seededOrderNumbers: string[];
}> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development verification seeds must never run in production');
  }

  const { tenantAId, execUserId, opsManagerUserId } = await seedDevAuthUsers(connectionString);
  const { seededCustomerIds } = await seedPhase05Customers(connectionString);
  await seedPhase09CatalogOrders(connectionString);

  const env = parseApiEnv(process.env);
  const envService = { env } as ApiEnvService;
  const aes = new AesGcmService(envService);
  const blindIndex = new BlindIndexService(envService);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const existingTasks = await tx
        .select({
          id: schema.verificationTasks.id,
          orderNumber: schema.orders.orderNumber,
        })
        .from(schema.verificationTasks)
        .innerJoin(schema.orders, eq(schema.orders.id, schema.verificationTasks.orderId))
        .where(eq(schema.verificationTasks.tenantId, tenantAId));

      if (existingTasks.length > 0) {
        return {
          verificationTaskIds: existingTasks.map((t) => t.id),
          seededOrderNumbers: existingTasks.map((t) => t.orderNumber),
        };
      }

      const [variantMaroon] = await tx
        .select({
          variant: schema.productVariants,
          productName: schema.products.name,
        })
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
        .select({
          variant: schema.productVariants,
          productName: schema.products.name,
        })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
        .where(
          and(
            eq(schema.productVariants.tenantId, tenantAId),
            eq(schema.productVariants.sku, 'PNJ-IVR-L'),
          ),
        )
        .limit(1);

      if (!variantMaroon || !variantPunjabi) {
        throw new Error('Phase 09 variants must be seeded before Phase 10 verification seed');
      }

      const farhanaCustomerId = seededCustomerIds[0];
      if (!farhanaCustomerId) {
        throw new Error('Missing seeded Farhana customer for Phase 10 seed');
      }

      // Ensure a secondary customer with prior RTO count so Advisory Risk Banner displays cleanly
      const rtoPhone = normalizeBdPhone('01819002211');
      const rtoBlindHash = blindIndex.computeTenantScopedHash(tenantAId, rtoPhone);
      const [existingRtoCust] = await tx
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(
          and(
            eq(schema.customers.tenantId, tenantAId),
            eq(schema.customers.phoneSearchHash, rtoBlindHash),
          ),
        )
        .limit(1);

      let rtoCustomerId = existingRtoCust?.id;
      if (!rtoCustomerId) {
        const [createdCust] = await tx
          .insert(schema.customers)
          .values({
            tenantId: tenantAId,
            displayName: 'Tanvir Ahmed',
            primaryPhoneEncrypted: aes.encrypt(rtoPhone, 'pii'),
            phoneMasked: maskBdPhone(rtoPhone),
            phoneSearchHash: rtoBlindHash,
            defaultDistrict: 'Dhaka',
            defaultArea: 'Mirpur 10',
            defaultAddressEncrypted: aes.encrypt('Mirpur 10', 'pii'),
            totalOrdersCount: 2,
            rtoCount: 1,
            notes: 'Sample customer profile with 1 prior RTO parcel for COD advisory checks.',
          })
          .returning({ id: schema.customers.id });
        if (!createdCust) {
          throw new Error('Failed to create secondary customer for Phase 10 seed');
        }
        rtoCustomerId = createdCust.id;
      }

      const createCodSample = async (opts: {
        customerId: string;
        recipientName: string;
        phone: string;
        district: string;
        area: string;
        addressLine: string;
        variantRow: typeof variantMaroon;
        deliveryFeeMinor: number;
        assignedUserId: string;
        advisoryFlags: AdvisoryRiskFlagDto[];
        status: 'PENDING' | 'CALLBACK_SCHEDULED';
        nextCallbackAt: Date | null;
      }) => {
        const [updatedTenant] = await tx
          .update(schema.tenants)
          .set({
            orderSeqCounter: sql`${schema.tenants.orderSeqCounter} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(schema.tenants.id, tenantAId))
          .returning({ orderSeqCounter: schema.tenants.orderSeqCounter });

        if (!updatedTenant) {
          throw new Error('Failed to advance tenant order sequence counter');
        }

        const year = new Date().getUTCFullYear();
        const orderNumber = `OPX-${year}-${String(updatedTenant.orderSeqCounter).padStart(6, '0')}`;
        const normPhone = normalizeBdPhone(opts.phone);
        const subtotal = opts.variantRow.variant.sellingPriceMinor;
        const total = subtotal + opts.deliveryFeeMinor;

        const [order] = await tx
          .insert(schema.orders)
          .values({
            tenantId: tenantAId,
            orderNumber,
            customerId: opts.customerId,
            status: 'PENDING_VERIFICATION',
            paymentMethod: 'COD',
            subtotalMinor: subtotal,
            discountMinor: 0,
            deliveryFeeMinor: opts.deliveryFeeMinor,
            totalMinor: total,
            codCollectibleMinor: total,
            currency: 'BDT',
            shippingAddressSnapshot: {
              recipientName: opts.recipientName,
              phoneMasked: maskBdPhone(normPhone),
              phoneEncrypted: aes.encrypt(normPhone, 'pii'),
              district: opts.district,
              area: opts.area,
              addressLineEncrypted: aes.encrypt(opts.addressLine, 'pii'),
            },
            assignedUserId: opts.assignedUserId,
            notes: 'Seeded COD order awaiting confirmation call',
            createdBy: opsManagerUserId,
          })
          .returning();

        if (!order) {
          throw new Error('Failed to seed sample COD order');
        }

        await tx.insert(schema.orderItems).values({
          tenantId: tenantAId,
          orderId: order.id,
          productId: opts.variantRow.variant.productId,
          variantId: opts.variantRow.variant.id,
          productNameSnapshot: opts.variantRow.productName,
          variantNameSnapshot: opts.variantRow.variant.variantName,
          skuSnapshot: opts.variantRow.variant.sku,
          unitPriceMinor: opts.variantRow.variant.sellingPriceMinor,
          quantity: 1,
          lineTotalMinor: opts.variantRow.variant.sellingPriceMinor,
        });

        await tx.insert(schema.orderStatusHistory).values({
          tenantId: tenantAId,
          orderId: order.id,
          fromStatus: null,
          toStatus: 'PENDING_VERIFICATION',
          changedBy: opsManagerUserId,
          reason: `Seeded COD verification task (${formatBdtMinor(total, 'en')})`,
        });

        const [lockedVar] = await tx
          .update(schema.productVariants)
          .set({
            stockQuantity: sql`${schema.productVariants.stockQuantity} - 1`,
            updatedAt: new Date(),
          })
          .where(eq(schema.productVariants.id, opts.variantRow.variant.id))
          .returning({ stockQuantity: schema.productVariants.stockQuantity });

        await tx.insert(schema.inventoryMovements).values({
          tenantId: tenantAId,
          variantId: opts.variantRow.variant.id,
          movementType: 'ORDER_RESERVE',
          quantityDelta: -1,
          balanceAfter: lockedVar?.stockQuantity ?? Math.max(0, opts.variantRow.variant.stockQuantity - 1),
          referenceType: 'order',
          referenceId: order.id,
          reason: `Reserved for seeded order ${orderNumber}`,
          actorUserId: opsManagerUserId,
        });

        const [task] = await tx
          .insert(schema.verificationTasks)
          .values({
            tenantId: tenantAId,
            orderId: order.id,
            assignedUserId: opts.assignedUserId,
            status: opts.status,
            attemptCount: opts.status === 'CALLBACK_SCHEDULED' ? 1 : 0,
            advisoryRiskFlags: opts.advisoryFlags,
            nextCallbackAt: opts.nextCallbackAt,
          })
          .returning({ id: schema.verificationTasks.id });

        if (!task) {
          throw new Error('Failed to create seeded verification task');
        }

        if (opts.status === 'CALLBACK_SCHEDULED' && opts.nextCallbackAt) {
          await tx.insert(schema.verificationAttempts).values({
            tenantId: tenantAId,
            verificationTaskId: task.id,
            orderId: order.id,
            actorUserId: opts.assignedUserId,
            outcome: 'CALLBACK_REQUESTED',
            notes: 'Buyer requested callback around afternoon break.',
            durationSeconds: 32,
          });
          await tx.insert(schema.callbackSchedules).values({
            tenantId: tenantAId,
            verificationTaskId: task.id,
            scheduledFor: opts.nextCallbackAt,
            status: 'PENDING',
            createdBy: opts.assignedUserId,
          });
        }

        return { taskId: task.id, orderNumber };
      };

      const overdueTime = new Date(Date.now() - 10 * 60 * 1000);
      const first = await createCodSample({
        customerId: farhanaCustomerId,
        recipientName: 'Farhana Akter',
        phone: '01712345678',
        district: 'Dhaka',
        area: 'Banani',
        addressLine: 'House 24, Road 11, Block F, Banani',
        variantRow: variantMaroon,
        deliveryFeeMinor: 7000,
        assignedUserId: execUserId,
        advisoryFlags: [],
        status: 'CALLBACK_SCHEDULED',
        nextCallbackAt: overdueTime,
      });

      const second = await createCodSample({
        customerId: rtoCustomerId,
        recipientName: 'Tanvir Ahmed',
        phone: rtoPhone,
        district: 'Dhaka',
        area: 'Mirpur 10',
        addressLine: 'Mirpur 10',
        variantRow: variantPunjabi,
        deliveryFeeMinor: 7000,
        assignedUserId: execUserId,
        advisoryFlags: [
          {
            code: 'PRIOR_RTO_HISTORY',
            severity: 'ATTENTION',
            label: 'Previous RTO parcel history',
            evidence: '1 previous RTO parcel(s) recorded on customer profile',
          },
          {
            code: 'INCOMPLETE_ADDRESS',
            severity: 'INFO',
            label: 'Short delivery address detail',
            evidence:
              'Address line is under 10 characters; confirm house number, road, or landmark during verification',
          },
        ],
        status: 'PENDING',
        nextCallbackAt: null,
      });

      return {
        verificationTaskIds: [first.taskId, second.taskId],
        seededOrderNumbers: [first.orderNumber, second.orderNumber],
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed verification tasks');
  }
  const result = await seedPhase10Verification(url);
  console.log('Seeded Phase 10 COD verification tasks:', result);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 10 verification seed failed:', err);
    process.exit(1);
  });
}
