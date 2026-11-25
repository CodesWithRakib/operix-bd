import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';

export interface SeededTenantsResult {
  tenantAId: string;
  tenantBId: string;
}

export async function seedDevTenants(connectionString: string): Promise<SeededTenantsResult> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development tenant seeds must never run in production');
  }

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const ensureTenant = async (input: {
        name: string;
        slug: string;
        locale: string;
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

        return tenantId;
      };

      const tenantAId = await ensureTenant({
        name: 'Dhaka Style Hub',
        slug: 'dhaka-style-hub',
        locale: 'bn',
        codVerificationRequired: true,
        codMaxAttempts: 3,
      });

      const tenantBId = await ensureTenant({
        name: 'Chattogram Glow',
        slug: 'chattogram-glow',
        locale: 'en',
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
