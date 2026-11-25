import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase05Customers } from './phase05-customers.seed.js';

export async function seedPhase09CatalogOrders(connectionString: string): Promise<{
  categoryIds: string[];
  productIds: string[];
  variantIds: string[];
}> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development catalog/order seeds must never run in production');
  }

  const { tenantAId, execUserId } = await seedDevAuthUsers(connectionString);
  await seedPhase05Customers(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const existing = await tx
        .select({ id: schema.products.id })
        .from(schema.products)
        .where(eq(schema.products.tenantId, tenantAId));

      if (existing.length > 0) {
        const variants = await tx
          .select({ id: schema.productVariants.id })
          .from(schema.productVariants)
          .where(eq(schema.productVariants.tenantId, tenantAId));
        const cats = await tx
          .select({ id: schema.productCategories.id })
          .from(schema.productCategories)
          .where(eq(schema.productCategories.tenantId, tenantAId));
        return {
          categoryIds: cats.map((c) => c.id),
          productIds: existing.map((p) => p.id),
          variantIds: variants.map((v) => v.id),
        };
      }

      const [catSaree] = await tx
        .insert(schema.productCategories)
        .values({ tenantId: tenantAId, name: 'Jamdani & Sarees' })
        .returning({ id: schema.productCategories.id });
      const [catPunjabi] = await tx
        .insert(schema.productCategories)
        .values({ tenantId: tenantAId, name: 'Menswear & Punjabi' })
        .returning({ id: schema.productCategories.id });

      if (!catSaree || !catPunjabi) {
        throw new Error('Failed to insert seed categories');
      }

      const [prodJamdani] = await tx
        .insert(schema.products)
        .values({
          tenantId: tenantAId,
          categoryId: catSaree.id,
          name: 'Dhakai Jamdani Festive Saree',
          description: 'Handloom 84-count cotton Jamdani saree with contrasting golden paer.',
          isActive: true,
        })
        .returning({ id: schema.products.id });

      const [prodPunjabi] = await tx
        .insert(schema.products)
        .values({
          tenantId: tenantAId,
          categoryId: catPunjabi.id,
          name: 'Premium Cotton Eid Punjabi',
          description: 'Breathable Comilla cotton Punjabi tailored for Dhaka festive weather.',
          isActive: true,
        })
        .returning({ id: schema.products.id });

      if (!prodJamdani || !prodPunjabi) {
        throw new Error('Failed to insert seed products');
      }

      const insertedVariants = await tx
        .insert(schema.productVariants)
        .values([
          {
            tenantId: tenantAId,
            productId: prodJamdani.id,
            sku: 'JMD-MRN-STD',
            variantName: 'Maroon / 12 Haat + Blouse',
            sellingPriceMinor: 245000,
            costPriceMinor: 165000,
            stockQuantity: 18,
            lowStockThreshold: 5,
            isActive: true,
          },
          {
            tenantId: tenantAId,
            productId: prodJamdani.id,
            sku: 'JMD-EMR-STD',
            variantName: 'Emerald Green / 12 Haat',
            sellingPriceMinor: 265000,
            costPriceMinor: 178000,
            stockQuantity: 3,
            lowStockThreshold: 5,
            isActive: true,
          },
          {
            tenantId: tenantAId,
            productId: prodPunjabi.id,
            sku: 'PNJ-IVR-L',
            variantName: 'Ivory / Size L',
            sellingPriceMinor: 165000,
            costPriceMinor: 98000,
            stockQuantity: 25,
            lowStockThreshold: 5,
            isActive: true,
          },
        ])
        .returning({
          id: schema.productVariants.id,
          stockQuantity: schema.productVariants.stockQuantity,
          sku: schema.productVariants.sku,
        });

      for (const variant of insertedVariants) {
        await tx.insert(schema.inventoryMovements).values({
          tenantId: tenantAId,
          variantId: variant.id,
          movementType: 'MANUAL_ADJUST',
          quantityDelta: variant.stockQuantity,
          balanceAfter: variant.stockQuantity,
          referenceType: 'seed',
          reason: `Initial opening stock for ${variant.sku}`,
          actorUserId: execUserId,
        });
      }

      return {
        categoryIds: [catSaree.id, catPunjabi.id],
        productIds: [prodJamdani.id, prodPunjabi.id],
        variantIds: insertedVariants.map((v) => v.id),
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 09 data');
  }
  const seeded = await seedPhase09CatalogOrders(url);
  console.log('Seeded Phase 09 Catalog & Inventory:', seeded);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 09 catalog seed failed:', err);
    process.exit(1);
  });
}
