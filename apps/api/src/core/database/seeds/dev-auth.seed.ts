import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PasswordService } from '../../../modules/auth/password.service.js';
import * as schema from '../schema/index.js';
import { seedRbacCatalog } from './rbac.seed.js';
import { seedDevTenants } from './dev-tenants.seed.js';

export interface SeededDevAuthResult {
  ownerUserId: string;
  execUserId: string;
  clientOwnerUserId: string;
  tenantAId: string;
}

export async function seedDevAuthUsers(connectionString: string): Promise<SeededDevAuthResult> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development auth user seeds must never run in production');
  }

  const { tenantAId } = await seedDevTenants(connectionString);
  const { rolesByCode } = await seedRbacCatalog(connectionString);

  const passwordService = new PasswordService();
  const passwordHash = await passwordService.hash('OperixDev#2026');

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const ensureUserWithRole = async (params: {
        email: string;
        fullName: string;
        isPlatformStaff: boolean;
        roleCode: string;
        tenantId: string | null;
      }): Promise<string> => {
        const lowerEmail = params.email.toLowerCase();
        const existing = await tx
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(sql`LOWER(${schema.users.email}) = ${lowerEmail}`)
          .limit(1);

        let userId = existing[0]?.id;
        if (!userId) {
          const [created] = await tx
            .insert(schema.users)
            .values({
              email: lowerEmail,
              fullName: params.fullName,
              passwordHash,
              status: 'ACTIVE',
              emailVerifiedAt: new Date(),
              isPlatformStaff: params.isPlatformStaff,
            })
            .returning({ id: schema.users.id });
          if (!created) {
            throw new Error(`Failed to seed dev user ${lowerEmail}`);
          }
          userId = created.id;

          await tx.insert(schema.auditLogs).values({
            tenantId: params.tenantId,
            actorType: 'SYSTEM_WORKER',
            action: 'AUTH_DEV_SEED_USER_CREATED',
            entityType: 'user',
            entityId: userId,
            afterData: { email: lowerEmail, roleCode: params.roleCode },
          });
        }

        const roleId = rolesByCode[params.roleCode];
        if (!roleId) {
          throw new Error(`Missing system role ${params.roleCode}`);
        }

        const existingRole = await tx
          .select({ id: schema.userRoles.id })
          .from(schema.userRoles)
          .where(
            sql`${schema.userRoles.userId} = ${userId} AND ${schema.userRoles.roleId} = ${roleId} AND COALESCE(${schema.userRoles.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid) = ${params.tenantId ?? '00000000-0000-0000-0000-000000000000'}::uuid`,
          )
          .limit(1);

        if (existingRole.length === 0) {
          await tx.insert(schema.userRoles).values({
            userId,
            roleId,
            tenantId: params.tenantId,
          });
        }

        return userId;
      };

      const ownerUserId = await ensureUserWithRole({
        email: 'owner@local.operixbd.com',
        fullName: 'Tariq Mahmud (Platform Owner)',
        isPlatformStaff: true,
        roleCode: 'PLATFORM_OWNER',
        tenantId: null,
      });

      const execUserId = await ensureUserWithRole({
        email: 'exec@local.operixbd.com',
        fullName: 'Nusrat Jahan (Operations Executive)',
        isPlatformStaff: true,
        roleCode: 'OPERATIONS_EXECUTIVE',
        tenantId: tenantAId,
      });

      const clientOwnerUserId = await ensureUserWithRole({
        email: 'client@local.operixbd.com',
        fullName: 'Kamrul Hasan (Client Owner)',
        isPlatformStaff: false,
        roleCode: 'CLIENT_OWNER',
        tenantId: tenantAId,
      });

      await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, ownerUserId))
        .limit(1);

      return {
        ownerUserId,
        execUserId,
        clientOwnerUserId,
        tenantAId,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed dev auth users');
  }
  const seeded = await seedDevAuthUsers(url);
  console.log('Seeded development auth users (dev password: OperixDev#2026):', seeded);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Dev auth seed failed:', err);
    process.exit(1);
  });
}
