import '@operix/config/load-env';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedPhase04Reference } from './phase04-reference.seed.js';

export interface SeededTenantsResult {
  tenantAId: string;
  tenantBId: string;
}

export const DEFAULT_ONBOARDING_ITEMS = [
  { itemKey: 'agreement_signed', title: 'Service Agreement v1.0 accepted by Client Owner', isRequired: true, sortOrder: 1 },
  { itemKey: 'policies_confirmed', title: 'Escalation contact, return address & COD policies confirmed', isRequired: true, sortOrder: 2 },
  { itemKey: 'channel_connected', title: 'Primary Facebook/Instagram/WhatsApp or Live Chat connected', isRequired: true, sortOrder: 3 },
  { itemKey: 'catalog_seeded', title: 'Initial SKU catalog & selling prices loaded', isRequired: true, sortOrder: 4 },
  { itemKey: 'courier_configured', title: 'Courier pickup store & booking credentials configured', isRequired: false, sortOrder: 5 },
  { itemKey: 'staff_trained', title: 'Assigned operations team briefed on client brand SOP', isRequired: false, sortOrder: 6 },
] as const;

export async function seedDevTenants(connectionString: string): Promise<SeededTenantsResult> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development tenant seeds must never run in production');
  }

  const { plansByCode } = await seedPhase04Reference(connectionString);
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const ensureTenant = async (input: {
        name: string;
        slug: string;
        locale: string;
        niche: string;
        escalationName: string;
        escalationPhone: string;
        planCode: string;
        codVerificationRequired: boolean;
        codMaxAttempts: number;
      }): Promise<string> => {
        const existing = await tx
          .select({ id: schema.tenants.id })
          .from(schema.tenants)
          .where(eq(schema.tenants.slug, input.slug))
          .limit(1);

        let tenantId = existing[0]?.id;
        if (!tenantId) {
          const [created] = await tx
            .insert(schema.tenants)
            .values({
              name: input.name,
              slug: input.slug,
              status: 'ACTIVE',
              timezone: 'Asia/Dhaka',
              currency: 'BDT',
              locale: input.locale,
            })
            .returning({ id: schema.tenants.id });
          if (!created) {
            throw new Error(`Failed to seed tenant ${input.slug}`);
          }
          tenantId = created.id;

          await tx.insert(schema.auditLogs).values({
            tenantId,
            actorType: 'SYSTEM_WORKER',
            action: 'TENANT_DEV_SEED_CREATED',
            entityType: 'tenant',
            entityId: tenantId,
            afterData: { slug: input.slug, name: input.name },
          });
        }

        await tx
          .insert(schema.tenantSettings)
          .values({
            tenantId,
            codVerificationRequired: input.codVerificationRequired,
            codMaxAttempts: input.codMaxAttempts,
            portalShowConversations: true,
          })
          .onConflictDoNothing({ target: schema.tenantSettings.tenantId });

        await tx
          .insert(schema.clientProfiles)
          .values({
            tenantId,
            legalBusinessName: `${input.name} Ltd.`,
            brandName: input.name,
            niche: input.niche,
            escalationContactName: input.escalationName,
            escalationPhone: input.escalationPhone,
            returnAddress: 'House 14, Road 6, Dhanmondi, Dhaka 1205',
            refundPolicyText: '7-day exchange or bKash refund on damaged items.',
            deliveryPolicyText: 'Inside Dhaka 48h (BDT 70), Outside Dhaka 72-96h (BDT 130).',
          })
          .onConflictDoNothing({ target: schema.clientProfiles.tenantId });

        for (let day = 0; day <= 6; day += 1) {
          await tx
            .insert(schema.tenantBusinessHours)
            .values({
              tenantId,
              dayOfWeek: day,
              isOpen: day !== 5, // Friday closed in BD
              openTime: '10:00',
              closeTime: '22:00',
            })
            .onConflictDoNothing({
              target: [schema.tenantBusinessHours.tenantId, schema.tenantBusinessHours.dayOfWeek],
            });
        }

        const [existingChecklist] = await tx
          .select({ id: schema.clientOnboardingChecklists.id })
          .from(schema.clientOnboardingChecklists)
          .where(eq(schema.clientOnboardingChecklists.tenantId, tenantId))
          .limit(1);

        let checklistId = existingChecklist?.id;
        if (!checklistId) {
          const [createdChecklist] = await tx
            .insert(schema.clientOnboardingChecklists)
            .values({
              tenantId,
              status: 'COMPLETED',
              completedAt: new Date(),
            })
            .returning({ id: schema.clientOnboardingChecklists.id });
          checklistId = createdChecklist?.id;
        }

        if (checklistId) {
          for (const item of DEFAULT_ONBOARDING_ITEMS) {
            await tx
              .insert(schema.clientOnboardingItems)
              .values({
                tenantId,
                checklistId,
                itemKey: item.itemKey,
                title: item.title,
                isRequired: item.isRequired,
                isCompleted: true,
                verifiedAt: new Date(),
                sortOrder: item.sortOrder,
              })
              .onConflictDoNothing({
                target: [schema.clientOnboardingItems.checklistId, schema.clientOnboardingItems.itemKey],
              });
          }
        }

        const planId = plansByCode[input.planCode];
        if (planId) {
          const [existingSub] = await tx
            .select({ id: schema.subscriptions.id })
            .from(schema.subscriptions)
            .where(eq(schema.subscriptions.tenantId, tenantId))
            .limit(1);

          if (!existingSub) {
            const now = new Date();
            const periodEnd = new Date(now.getTime() + 30 * 86400 * 1000);
            await tx.insert(schema.subscriptions).values({
              tenantId,
              planId,
              status: 'ACTIVE',
              billingCycle: 'MONTHLY',
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              autoRenew: true,
            });
          }
        }

        return tenantId;
      };

      const tenantAId = await ensureTenant({
        name: 'Dhaka Style Hub',
        slug: 'dhaka-style-hub',
        locale: 'bn',
        niche: 'Fashion & Apparel',
        escalationName: 'Kamrul Hasan',
        escalationPhone: '+8801711223344',
        planCode: 'GROWTH',
        codVerificationRequired: true,
        codMaxAttempts: 3,
      });

      const tenantBId = await ensureTenant({
        name: 'Chattogram Glow',
        slug: 'chattogram-glow',
        locale: 'en',
        niche: 'Skincare & Beauty',
        escalationName: 'Farhana Yasmin',
        escalationPhone: '+8801811223344',
        planCode: 'STARTER',
        codVerificationRequired: false,
        codMaxAttempts: 2,
      });

      return { tenantAId, tenantBId };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed tenants');
  }
  const seeded = await seedDevTenants(url);
  console.log('Seeded development tenants:', seeded);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Development seed failed:', err);
    process.exit(1);
  });
}
