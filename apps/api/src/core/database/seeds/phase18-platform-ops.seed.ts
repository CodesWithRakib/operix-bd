import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';

export interface SeededPhase18Result {
  seededFlagsCount: number;
  seededIntegrationsCount: number;
  seededBackupsCount: number;
}

const DEFAULT_FEATURE_FLAGS = [
  {
    flagKey: 'sms_enabled',
    description: 'Enable transactional SMS channel delivery across notification workflows (MOD-015 / MOD-020).',
    defaultEnabled: false,
  },
  {
    flagKey: 'paperfly_enabled',
    description: 'Enable Paperfly courier adapter booking and webhook ingestion.',
    defaultEnabled: false,
  },
  {
    flagKey: 'ai_global_enabled',
    description: 'Global master switch allowing AI reply draft assistance for opted-in seller tenants.',
    defaultEnabled: true,
  },
  {
    flagKey: 'maintenance_mode',
    description: 'Place public and tenant mutation endpoints into read-only maintenance mode (except /platform and /health).',
    defaultEnabled: false,
  },
] as const;

const DEFAULT_INTEGRATION_CONFIGS = [
  {
    provider: 'META_GRAPH',
    healthStatus: 'UP',
    configJson: { graphVersion: 'v26.0', surface: 'Facebook Messenger & Instagram DM', webhookVerified: true },
  },
  {
    provider: 'WHATSAPP_CLOUD',
    healthStatus: 'UP',
    configJson: { graphVersion: 'v26.0', surface: 'WhatsApp Cloud Business Messaging' },
  },
  {
    provider: 'STEADFAST',
    healthStatus: 'UP',
    configJson: { adapter: 'Steadfast Courier BD', baseUrl: 'https://portal.packzy.com/api/v1' },
  },
  {
    provider: 'PATHAO',
    healthStatus: 'UP',
    configJson: { adapter: 'Pathao Courier BD', baseUrl: 'https://api-hermes.pathao.com' },
  },
  {
    provider: 'REDX',
    healthStatus: 'UP',
    configJson: { adapter: 'RedX Logistics BD', baseUrl: 'https://openapi.redx.com.bd/v1.0.0-beta' },
  },
  {
    provider: 'PAPERFLY',
    healthStatus: 'NOT_CONFIGURED',
    configJson: { adapter: 'Paperfly Wing BD', gatedByFlag: 'paperfly_enabled' },
  },
  {
    provider: 'SSLCOMMERZ',
    healthStatus: 'UP',
    configJson: { adapter: 'SSLCommerz Payment Gateway (BDT)', mode: 'sandbox' },
  },
  {
    provider: 'SMTP_EMAIL',
    healthStatus: 'UP',
    configJson: { adapter: 'Transactional SMTP / Mailpit Relay' },
  },
  {
    provider: 'AI_ADAPTER',
    healthStatus: 'UP',
    configJson: { adapter: 'Redacted AI Draft Suggestion Adapter', piiRedactionEnforced: true },
  },
  {
    provider: 'PLATFORM_SETTINGS',
    healthStatus: 'UP',
    configJson: {
      maintenanceMode: false,
      maintenanceMessage: null,
      defaultRetentionDays: 730,
    },
  },
] as const;

export async function seedPhase18PlatformOps(
  connectionString: string,
): Promise<SeededPhase18Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 18 synthetic seeds must never run in production');
  }

  const { ownerUserId } = await seedDevAuthUsers(connectionString);
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      for (const flag of DEFAULT_FEATURE_FLAGS) {
        await tx
          .insert(schema.featureFlags)
          .values({
            flagKey: flag.flagKey,
            description: flag.description,
            defaultEnabled: flag.defaultEnabled,
            tenantOverrides: {},
            updatedBy: ownerUserId,
          })
          .onConflictDoNothing({ target: schema.featureFlags.flagKey });
      }

      for (const item of DEFAULT_INTEGRATION_CONFIGS) {
        await tx
          .insert(schema.integrationConfigs)
          .values({
            provider: item.provider,
            configJson: item.configJson,
            healthStatus: item.healthStatus,
            lastCheckedAt: new Date(),
          })
          .onConflictDoNothing({ target: schema.integrationConfigs.provider });
      }

      const existingBackups = await tx
        .select({ id: schema.backupRecords.id })
        .from(schema.backupRecords)
        .limit(1);

      let seededBackupsCount = 0;
      if (existingBackups.length === 0) {
        await tx.insert(schema.backupRecords).values([
          {
            backupType: 'AUTOMATED_PG',
            status: 'SUCCEEDED',
            rpoMinutes: 5,
            rtoMinutes: null,
            verifiedBy: null,
            notes: 'Nightly PostgreSQL 18 PITR WAL archive snapshot completed.',
          },
          {
            backupType: 'RESTORE_DRILL',
            status: 'VERIFIED',
            rpoMinutes: 5,
            rtoMinutes: 34,
            verifiedBy: ownerUserId,
            notes: 'Quarterly staging restore drill verified FORCE RLS & row counts.',
          },
        ]);
        seededBackupsCount = 2;
      }

      const existingJobs = await tx
        .select({ id: schema.jobFailures.id })
        .from(schema.jobFailures)
        .where(eq(schema.jobFailures.jobId, 'seed-dlq-001'))
        .limit(1);

      if (existingJobs.length === 0) {
        await tx.insert(schema.jobFailures).values({
          queueName: 'notifications',
          jobId: 'seed-dlq-001',
          jobName: 'notifications.dispatch',
          tenantId: null,
          payloadSanitized: {
            channel: 'EMAIL',
            recipient: 'ops-digest@local.operixbd.com',
            authorization: '[REDACTED]',
          },
          errorMessage: 'SMTP relay timeout after 5 retry attempts',
          attemptsMade: 5,
          status: 'DEAD_LETTERED',
        });
      }

      return {
        seededFlagsCount: DEFAULT_FEATURE_FLAGS.length,
        seededIntegrationsCount: DEFAULT_INTEGRATION_CONFIGS.length,
        seededBackupsCount,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 18 data');
  }
  const res = await seedPhase18PlatformOps(url);
  console.log('Seeded Phase 18 platform ops data:', res);
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runCli().catch((err) => {
    console.error('Failed seeding Phase 18 data:', err);
    process.exit(1);
  });
}
