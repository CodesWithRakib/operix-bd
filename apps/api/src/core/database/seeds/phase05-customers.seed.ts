import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { maskBdPhone, normalizeBdPhone } from '@operix/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AesGcmService } from '../../../core/crypto/aes-gcm.service.js';
import { BlindIndexService } from '../../../core/crypto/blind-index.service.js';
import type { ApiEnvService } from '../../config/core-config.module.js';
import * as schema from '../schema/index.js';
import { seedDevTenants } from './dev-tenants.seed.js';

export async function seedPhase05Customers(connectionString: string): Promise<{
  seededCustomerIds: string[];
}> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development customer seeds must never run in production');
  }

  const env = parseApiEnv(process.env);
  const envService = { env } as ApiEnvService;
  const aes = new AesGcmService(envService);
  const blindIndex = new BlindIndexService(envService);
  const { tenantAId } = await seedDevTenants(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const existing = await tx
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(eq(schema.customers.tenantId, tenantAId))
        .limit(1);

      if (existing.length > 0) {
        return { seededCustomerIds: existing.map((r) => r.id) };
      }

      const samples = [
        {
          displayName: 'Farhana Akter',
          phoneRaw: '+8801715223344',
          email: 'farhana.akter@example.com',
          district: 'Dhaka',
          area: 'Banani',
          addressLine: 'House 24, Road 11, Block F, Banani, Dhaka',
          totalOrdersCount: 4,
          rtoCount: 0,
          notes: 'Repeat customer; prefers pre-delivery call before 5 PM.',
          identities: [
            {
              channel: 'MESSENGER' as const,
              externalUserId: 'psid_dhaka_farhana_01',
              displayName: 'Farhana Akter',
            },
            {
              channel: 'INSTAGRAM' as const,
              externalUserId: 'igsid_farhana_99',
              displayName: '@farhana.styles',
            },
          ],
        },
        {
          displayName: 'Md. Rakibul Hasan',
          phoneRaw: '+8801819334455',
          email: 'rakibul.hasan@example.com',
          district: 'Chattogram',
          area: 'Nasirabad',
          addressLine: 'Flat 4B, Zakir Hossain Road, Nasirabad, Chattogram',
          totalOrdersCount: 2,
          rtoCount: 1,
          notes: 'Previously missed outside-Dhaka COD courier attempt; verify secondary landmark.',
          identities: [
            {
              channel: 'WHATSAPP' as const,
              externalUserId: '+8801819334455',
              displayName: 'Rakibul Hasan',
            },
          ],
        },
        {
          displayName: 'Farhana Duplicate Profile',
          phoneRaw: '+8801715998877',
          email: 'farhana.alt@example.com',
          district: 'Dhaka',
          area: 'Gulshan 2',
          addressLine: 'Road 71, Gulshan 2, Dhaka',
          totalOrdersCount: 1,
          rtoCount: 0,
          notes: 'Secondary IG inquiry matching buyer Farhana; candidate for merge walkthrough.',
          identities: [
            {
              channel: 'WEBSITE_CHAT' as const,
              externalUserId: 'visitor_web_farhana_02',
              displayName: 'Web Visitor #442',
            },
          ],
        },
      ];

      const seededIds: string[] = [];

      for (const item of samples) {
        const normalizedPhone = normalizeBdPhone(item.phoneRaw);
        const phoneHash = blindIndex.computeTenantScopedHash(tenantAId, normalizedPhone);

        const [created] = await tx
          .insert(schema.customers)
          .values({
            tenantId: tenantAId,
            displayName: item.displayName,
            primaryPhoneEncrypted: aes.encrypt(normalizedPhone, 'pii'),
            phoneMasked: maskBdPhone(normalizedPhone),
            phoneSearchHash: phoneHash,
            emailEncrypted: aes.encrypt(item.email, 'pii'),
            defaultDistrict: item.district,
            defaultArea: item.area,
            defaultAddressEncrypted: aes.encrypt(item.addressLine, 'pii'),
            totalOrdersCount: item.totalOrdersCount,
            rtoCount: item.rtoCount,
            notes: item.notes,
          })
          .returning({ id: schema.customers.id });

        if (!created) {
          throw new Error(`Failed to seed sample customer ${item.displayName}`);
        }
        seededIds.push(created.id);

        for (const idItem of item.identities) {
          const [existingIdentity] = await tx
            .select({ id: schema.customerIdentities.id })
            .from(schema.customerIdentities)
            .where(
              and(
                eq(schema.customerIdentities.tenantId, tenantAId),
                eq(schema.customerIdentities.channel, idItem.channel),
                eq(schema.customerIdentities.externalUserId, idItem.externalUserId),
              ),
            )
            .limit(1);

          if (!existingIdentity) {
            await tx.insert(schema.customerIdentities).values({
              tenantId: tenantAId,
              customerId: created.id,
              channel: idItem.channel,
              externalUserId: idItem.externalUserId,
              displayName: idItem.displayName,
            });
          }
        }
      }

      return { seededCustomerIds: seededIds };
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
  const result = await seedPhase05Customers(url);
  console.log('Seeded Phase 05 sample customers:', result);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 05 customer seed failed:', err);
    process.exit(1);
  });
}
