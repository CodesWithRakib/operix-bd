import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PasswordService } from '../../../modules/auth/password.service.js';
import * as schema from '../schema/index.js';
import { seedRbacCatalog } from './rbac.seed.js';
import { seedDevTenants } from './dev-tenants.seed.js';
import { seedPhase04Reference } from './phase04-reference.seed.js';

export interface SeededDevAuthResult {
  ownerUserId: string;
  execUserId: string;
  clientOwnerUserId: string;
  salesUserId: string;
  opsManagerUserId: string;
  financeUserId: string;
  tenantAId: string;
  tenantBId: string;
}

export async function seedDevAuthUsers(connectionString: string): Promise<SeededDevAuthResult> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development auth user seeds must never run in production');
  }

  const { tenantAId, tenantBId } = await seedDevTenants(connectionString);
  const { rolesByCode } = await seedRbacCatalog(connectionString);
  const { leadSourcesByCode } = await seedPhase04Reference(connectionString);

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

      const clientManagerUserId = await ensureUserWithRole({
        email: 'client.mgr@local.operixbd.com',
        fullName: 'Farhana Kabir (Client Manager)',
        isPlatformStaff: false,
        roleCode: 'CLIENT_MANAGER',
        tenantId: tenantAId,
      });

      const salesUserId = await ensureUserWithRole({
        email: 'sales@local.operixbd.com',
        fullName: 'Rafiqul Islam (Sales Agent)',
        isPlatformStaff: true,
        roleCode: 'SALES_AGENT',
        tenantId: null,
      });

      const opsManagerUserId = await ensureUserWithRole({
        email: 'ops@local.operixbd.com',
        fullName: 'Sadia Chowdhury (Operations Manager)',
        isPlatformStaff: true,
        roleCode: 'OPERATIONS_MANAGER',
        tenantId: null,
      });

      const financeUserId = await ensureUserWithRole({
        email: 'finance@local.operixbd.com',
        fullName: 'Nadia Rahman (Finance Manager)',
        isPlatformStaff: true,
        roleCode: 'FINANCE_MANAGER',
        tenantId: null,
      });

      // Ensure explicit Phase 04 Tenant Membership for Client Owner & Client Manager (`tenantAId`)
      await tx
        .insert(schema.tenantMembers)
        .values([
          {
            tenantId: tenantAId,
            userId: clientOwnerUserId,
            status: 'ACTIVE',
            isPrimaryOwner: true,
          },
          {
            tenantId: tenantAId,
            userId: clientManagerUserId,
            status: 'ACTIVE',
            isPrimaryOwner: false,
          },
        ])
        .onConflictDoNothing({
          target: [schema.tenantMembers.tenantId, schema.tenantMembers.userId],
        });

      // Ensure explicit Phase 04 Staff-to-Client assignments:
      // `exec` assigned ONLY to `tenantAId` (never `tenantBId` -> cross-tenant isolation enforced)
      const ensureStaffAssignment = async (userId: string, tenantId: string, role: string) => {
        const [existing] = await tx
          .select({ id: schema.staffClientAssignments.id })
          .from(schema.staffClientAssignments)
          .where(
            and(
              eq(schema.staffClientAssignments.userId, userId),
              eq(schema.staffClientAssignments.tenantId, tenantId),
            ),
          )
          .limit(1);
        if (!existing) {
          await tx.insert(schema.staffClientAssignments).values({
            userId,
            tenantId,
            assignmentRole: role,
            isActive: true,
            assignedBy: ownerUserId,
          });
        }
      };

      await ensureStaffAssignment(execUserId, tenantAId, 'OPERATIONS_EXECUTIVE');
      await ensureStaffAssignment(opsManagerUserId, tenantAId, 'OPERATIONS_MANAGER');
      await ensureStaffAssignment(opsManagerUserId, tenantBId, 'OPERATIONS_MANAGER');

      // Ensure baseline v1.0 service agreement on both seeded ACTIVE tenants
      const termsHash = createHash('sha256').update('OPERIX-BD-SLA-AGREEMENT-V1.0').digest('hex');
      for (const tid of [tenantAId, tenantBId]) {
        await tx
          .insert(schema.serviceAgreements)
          .values({
            tenantId: tid,
            version: '1.0',
            termsHash,
            acceptedByUserId: clientOwnerUserId,
            acceptedAt: new Date(),
          })
          .onConflictDoNothing({
            target: [schema.serviceAgreements.tenantId, schema.serviceAgreements.version],
          });
      }

      // Seed synthetic sample CRM lead if empty for local exploration
      const existingLeads = await tx.select({ id: schema.leads.id }).from(schema.leads).limit(1);
      if (existingLeads.length === 0) {
        await tx.insert(schema.leads).values([
          {
            businessName: 'Padma Organic Mart',
            ownerName: 'Mahmudul Hasan',
            phoneNormalized: '+8801715001122',
            email: 'founder@padmaorganic.example.com',
            niche: 'Organic Foods',
            socialHandle: '@padmaorganicbd',
            leadSourceId: leadSourcesByCode['FACEBOOK_AD'] ?? null,
            stage: 'DEMO',
            assignedSalesUserId: salesUserId,
            estimatedMonthlyOrders: 320,
            notes: 'High COD volume outside Dhaka; requested verification workflow walkthrough.',
          },
          {
            businessName: 'Rajshahi Silk Loom',
            ownerName: 'Tasnim Akter',
            phoneNormalized: '+8801915003344',
            email: 'ops@rajshahisilk.example.com',
            niche: 'Fashion & Apparel',
            socialHandle: '@rajshahisilklm',
            leadSourceId: leadSourcesByCode['REFERRAL'] ?? null,
            stage: 'WON',
            assignedSalesUserId: salesUserId,
            estimatedMonthlyOrders: 450,
            notes: 'Ready to convert to tenant on Growth Operations plan.',
          },
        ]);
      }

      return {
        ownerUserId,
        execUserId,
        clientOwnerUserId,
        salesUserId,
        opsManagerUserId,
        financeUserId,
        tenantAId,
        tenantBId,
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
