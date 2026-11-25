import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedPhase06Inbox } from './phase06-inbox.seed.js';
import { seedDevTenants } from './dev-tenants.seed.js';

export const DEV_DEFAULT_WIDGET_KEY = 'opx_wk_dhakastyle_dev_01';

export async function seedPhase08Widget(connectionString: string): Promise<{
  widgetConfigId: string;
  widgetKey: string;
  channelConnectionId: string;
}> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development widget seeds must never run in production');
  }

  const { tenantAId } = await seedDevTenants(connectionString);
  await seedPhase06Inbox(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const [existingCfg] = await tx
        .select()
        .from(schema.chatWidgetConfigs)
        .where(eq(schema.chatWidgetConfigs.tenantId, tenantAId))
        .limit(1);

      if (existingCfg) {
        return {
          widgetConfigId: existingCfg.id,
          widgetKey: existingCfg.widgetKey,
          channelConnectionId: existingCfg.channelConnectionId,
        };
      }

      const extAccountId = `widget_${tenantAId}`;
      let [conn] = await tx
        .select()
        .from(schema.channelConnections)
        .where(
          and(
            eq(schema.channelConnections.channel, 'WEBSITE_CHAT'),
            eq(schema.channelConnections.externalAccountId, extAccountId),
          ),
        )
        .limit(1);

      if (!conn) {
        const [createdConn] = await tx
          .insert(schema.channelConnections)
          .values({
            tenantId: tenantAId,
            channel: 'WEBSITE_CHAT',
            externalAccountId: extAccountId,
            displayName: 'Website Live Chat Widget',
            status: 'ACTIVE',
            metadata: { adapter: 'WIDGET_GATEWAY' },
            lastSyncedAt: new Date(),
          })
          .returning();
        if (!createdConn) {
          throw new Error('Failed to create seeded WEBSITE_CHAT connection');
        }
        conn = createdConn;
      }

      const [cfg] = await tx
        .insert(schema.chatWidgetConfigs)
        .values({
          tenantId: tenantAId,
          widgetKey: DEV_DEFAULT_WIDGET_KEY,
          channelConnectionId: conn.id,
          allowedOrigins: [
            'http://localhost:5000',
            'http://127.0.0.1:5000',
            'https://shop.dhakastyle.example.com',
          ],
          brandColor: '#0F172A',
          welcomeMessageBn: 'আসসালামু আলাইকুম! ঢাকা স্টাইল হাব লাইভ চ্যাটে আপনাকে স্বাগতম। কীভাবে সাহায্য করতে পারি?',
          welcomeMessageEn: 'Assalamu alaikum! Welcome to Dhaka Style Hub Live Chat. How can we assist today?',
          isEnabled: true,
        })
        .returning();

      if (!cfg) {
        throw new Error('Failed to insert seeded chat_widget_configs');
      }

      return {
        widgetConfigId: cfg.id,
        widgetKey: cfg.widgetKey,
        channelConnectionId: conn.id,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set');
  }
  const result = await seedPhase08Widget(url);
  console.log('Seeded Phase 08 Website Widget:', result);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 08 widget seed failed:', err);
    process.exit(1);
  });
}
