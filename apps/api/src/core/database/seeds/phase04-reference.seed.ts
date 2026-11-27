import '@operix/config/load-env';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';

export interface SeededPhase04ReferenceResult {
  leadSourcesByCode: Record<string, string>;
  plansByCode: Record<string, string>;
}

const LEAD_SOURCE_SEEDS = [
  { code: 'FACEBOOK_AD', name: 'Facebook Lead Ad' },
  { code: 'INSTAGRAM', name: 'Instagram DM Outreach' },
  { code: 'REFERRAL', name: 'Partner / Client Referral' },
  { code: 'OUTBOUND', name: 'Direct Sales Outbound' },
  { code: 'WEBSITE', name: 'Operix BD Website Inquiry' },
] as const;

/**
 * Editable illustrative BDT subscription plans (`01-PRD` §13 / `DEC-B03`).
 * Marked `isIllustrativeSeed = true` so Platform Owners can update commercial pricing cleanly in UI.
 */
const PLAN_SEEDS = [
  {
    code: 'STARTER',
    name: 'Starter Growth',
    description: 'Illustrative starter package for emerging Facebook/Instagram sellers.',
    monthlyPriceMinor: 690000, // BDT 6,900
    includedOrdersQuota: 150,
    includedConversationsQuota: 600,
    includedCallsQuota: 150,
    overagePerOrderMinor: 3500, // BDT 35 per overage order
    features: [
      { featureKey: 'inbox.unified', isEnabled: true, limitValue: 2 },
      { featureKey: 'cod.verification', isEnabled: true, limitValue: 150 },
      { featureKey: 'courier.booking', isEnabled: true, limitValue: null },
      { featureKey: 'portal.self_service', isEnabled: true, limitValue: 2 },
      { featureKey: 'ai.assistance', isEnabled: false, limitValue: null },
    ],
  },
  {
    code: 'GROWTH',
    name: 'Growth Operations',
    description: 'Illustrative full-service package with dedicated verification and multi-channel sync.',
    monthlyPriceMinor: 1450000, // BDT 14,500
    includedOrdersQuota: 400,
    includedConversationsQuota: 2000,
    includedCallsQuota: 450,
    overagePerOrderMinor: 2500,
    features: [
      { featureKey: 'inbox.unified', isEnabled: true, limitValue: 4 },
      { featureKey: 'cod.verification', isEnabled: true, limitValue: 450 },
      { featureKey: 'courier.booking', isEnabled: true, limitValue: null },
      { featureKey: 'portal.self_service', isEnabled: true, limitValue: 5 },
      { featureKey: 'ai.assistance', isEnabled: true, limitValue: 500 },
    ],
  },
  {
    code: 'BUSINESS',
    name: 'Business Scale',
    description: 'Illustrative high-volume managed operations with priority SLA & AI opt-in.',
    monthlyPriceMinor: 2800000, // BDT 28,000
    includedOrdersQuota: 1200,
    includedConversationsQuota: 6000,
    includedCallsQuota: 1500,
    overagePerOrderMinor: 2000,
    features: [
      { featureKey: 'inbox.unified', isEnabled: true, limitValue: 10 },
      { featureKey: 'cod.verification', isEnabled: true, limitValue: 1500 },
      { featureKey: 'courier.booking', isEnabled: true, limitValue: null },
      { featureKey: 'portal.self_service', isEnabled: true, limitValue: 15 },
      { featureKey: 'ai.assistance', isEnabled: true, limitValue: 2500 },
    ],
  },
] as const;

export async function seedPhase04Reference(
  connectionString: string,
): Promise<SeededPhase04ReferenceResult> {
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const leadSourcesByCode: Record<string, string> = {};
      for (const src of LEAD_SOURCE_SEEDS) {
        const [existing] = await tx
          .select({ id: schema.leadSources.id })
          .from(schema.leadSources)
          .where(eq(schema.leadSources.code, src.code))
          .limit(1);

        if (existing) {
          leadSourcesByCode[src.code] = existing.id;
        } else {
          const [created] = await tx
            .insert(schema.leadSources)
            .values({ code: src.code, name: src.name, isActive: true })
            .returning({ id: schema.leadSources.id });
          if (!created) throw new Error(`Failed seeding lead_source ${src.code}`);
          leadSourcesByCode[src.code] = created.id;
        }
      }

      const plansByCode: Record<string, string> = {};
      for (const planDef of PLAN_SEEDS) {
        const [existing] = await tx
          .select({ id: schema.plans.id })
          .from(schema.plans)
          .where(eq(schema.plans.code, planDef.code))
          .limit(1);

        let planId = existing?.id;
        if (!planId) {
          const [created] = await tx
            .insert(schema.plans)
            .values({
              code: planDef.code,
              name: planDef.name,
              description: planDef.description,
              monthlyPriceMinor: planDef.monthlyPriceMinor,
              currency: 'BDT',
              includedOrdersQuota: planDef.includedOrdersQuota,
              includedConversationsQuota: planDef.includedConversationsQuota,
              includedCallsQuota: planDef.includedCallsQuota,
              overagePerOrderMinor: planDef.overagePerOrderMinor,
              isActive: true,
              isIllustrativeSeed: true,
            })
            .returning({ id: schema.plans.id });
          if (!created) throw new Error(`Failed seeding plan ${planDef.code}`);
          planId = created.id;
        }
        plansByCode[planDef.code] = planId;

        for (const feat of planDef.features) {
          await tx
            .insert(schema.planFeatures)
            .values({
              planId,
              featureKey: feat.featureKey,
              isEnabled: feat.isEnabled,
              limitValue: feat.limitValue,
            })
            .onConflictDoNothing({
              target: [schema.planFeatures.planId, schema.planFeatures.featureKey],
            });
        }
      }

      const courierSeeds = [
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

      for (const provider of courierSeeds) {
        await tx
          .insert(schema.courierProviders)
          .values(provider)
          .onConflictDoNothing({ target: [schema.courierProviders.code] });
      }

      return { leadSourcesByCode, plansByCode };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 04 reference');
  }
  const res = await seedPhase04Reference(url);
  console.log('Seeded Phase 04 reference data:', res);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 04 reference seed failed:', err);
    process.exit(1);
  });
}
