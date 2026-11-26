import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PasswordService } from '../../../modules/auth/password.service.js';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase13WorkforceTasks } from './phase13-workforce-tasks.seed.js';
import { seedPhase16Finance } from './phase16-finance.seed.js';
import { seedRbacCatalog } from './rbac.seed.js';

export interface SeededPhase17Result {
  supportAgentUserId: string;
  clientStaffUserId: string;
  clientFinanceUserId: string;
  sampleTicketId: string;
  sampleTicketNumber: string;
  supportSlaPolicyId: string;
}

export async function seedPhase17PortalSupport(
  connectionString: string,
): Promise<SeededPhase17Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 17 seeds must never run in production');
  }

  const { ownerUserId, opsManagerUserId, clientOwnerUserId, tenantAId } =
    await seedDevAuthUsers(connectionString);
  const { teamId } = await seedPhase13WorkforceTasks(connectionString);
  const { paidInvoiceId } = await seedPhase16Finance(connectionString);
  const { rolesByCode } = await seedRbacCatalog(connectionString);

  const passwordHash = await new PasswordService().hash('OperixDev#2026');
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const ensureUser = async (params: {
        email: string;
        fullName: string;
        isPlatformStaff: boolean;
        roleCode: string;
        tenantId: string | null;
      }): Promise<string> => {
        const lower = params.email.toLowerCase();
        const [existing] = await tx
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(sql`LOWER(${schema.users.email}) = ${lower}`)
          .limit(1);

        let userId = existing?.id;
        if (!userId) {
          const [created] = await tx
            .insert(schema.users)
            .values({
              email: lower,
              fullName: params.fullName,
              passwordHash,
              status: 'ACTIVE',
              emailVerifiedAt: new Date(),
              isPlatformStaff: params.isPlatformStaff,
            })
            .returning({ id: schema.users.id });
          if (!created) throw new Error(`Failed creating dev user ${lower}`);
          userId = created.id;
        }

        const roleId = rolesByCode[params.roleCode];
        if (!roleId) throw new Error(`Missing role ${params.roleCode}`);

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

        if (!params.isPlatformStaff && params.tenantId) {
          await tx
            .insert(schema.tenantMembers)
            .values({
              tenantId: params.tenantId,
              userId,
              isPrimaryOwner: false,
              status: 'ACTIVE',
              joinedAt: new Date(),
            })
            .onConflictDoNothing({
              target: [schema.tenantMembers.tenantId, schema.tenantMembers.userId],
            });
        }

        return userId;
      };

      const supportAgentUserId = await ensureUser({
        email: 'support@local.operixbd.com',
        fullName: 'Tanvir Hossain (Support Agent)',
        isPlatformStaff: true,
        roleCode: 'SUPPORT_AGENT',
        tenantId: null,
      });

      const clientStaffUserId = await ensureUser({
        email: 'client.staff@local.operixbd.com',
        fullName: 'Mahmudul Hasan (Client Staff)',
        isPlatformStaff: false,
        roleCode: 'CLIENT_STAFF',
        tenantId: tenantAId,
      });

      const clientFinanceUserId = await ensureUser({
        email: 'client.finance@local.operixbd.com',
        fullName: 'Rubina Akter (Client Finance Viewer)',
        isPlatformStaff: false,
        roleCode: 'CLIENT_FINANCE_VIEWER',
        tenantId: tenantAId,
      });

      // Ensure employee + tenant assignment for Support Agent
      const [existingEmp] = await tx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.userId, supportAgentUserId))
        .limit(1);

      let supportEmpId = existingEmp?.id;
      if (!supportEmpId) {
        const [emp] = await tx
          .insert(schema.employees)
          .values({
            userId: supportAgentUserId,
            employeeCode: 'OPX-EMP-007',
            department: 'Client Support',
            jobTitle: 'Support Specialist',
            managerUserId: opsManagerUserId,
            employmentStatus: 'ACTIVE',
            joinedOn: '2026-03-01',
          })
          .returning({ id: schema.employees.id });
        if (!emp) throw new Error('Failed seeding support employee');
        supportEmpId = emp.id;
      }

      await tx
        .insert(schema.teamMembers)
        .values({ teamId, employeeId: supportEmpId })
        .onConflictDoNothing({ target: [schema.teamMembers.teamId, schema.teamMembers.employeeId] });

      const [existingAssign] = await tx
        .select({ id: schema.staffClientAssignments.id })
        .from(schema.staffClientAssignments)
        .where(
          and(
            eq(schema.staffClientAssignments.userId, supportAgentUserId),
            eq(schema.staffClientAssignments.tenantId, tenantAId),
          ),
        )
        .limit(1);
      if (!existingAssign) {
        await tx.insert(schema.staffClientAssignments).values({
          userId: supportAgentUserId,
          tenantId: tenantAId,
          assignmentRole: 'SUPPORT_AGENT',
          isActive: true,
          assignedBy: ownerUserId,
        });
      }

      // Seed SUPPORT_TICKET SLA policies for Tenant A
      const ticketPolicies = [
        { priority: 'NORMAL' as const, frt: 30, rt: 240 },
        { priority: 'HIGH' as const, frt: 15, rt: 120 },
      ];
      let supportSlaPolicyId = '';
      for (const p of ticketPolicies) {
        const [existingPol] = await tx
          .select({ id: schema.slaPolicies.id })
          .from(schema.slaPolicies)
          .where(
            and(
              eq(schema.slaPolicies.tenantId, tenantAId),
              eq(schema.slaPolicies.targetType, 'SUPPORT_TICKET'),
              eq(schema.slaPolicies.priority, p.priority),
            ),
          )
          .limit(1);
        let polId = existingPol?.id;
        if (!polId) {
          const [createdPol] = await tx
            .insert(schema.slaPolicies)
            .values({
              tenantId: tenantAId,
              targetType: 'SUPPORT_TICKET',
              priority: p.priority,
              firstResponseMinutes: p.frt,
              resolutionMinutes: p.rt,
              useBusinessHours: true,
              isActive: true,
            })
            .returning({ id: schema.slaPolicies.id });
          if (!createdPol) throw new Error('Failed creating SUPPORT_TICKET SLA policy');
          polId = createdPol.id;
        }
        if (!supportSlaPolicyId) supportSlaPolicyId = polId;
      }

      // Seed sample support ticket (`TKT-2026-0001`) with BOTH a public reply & a private internal note
      const sampleTicketNumber = 'TKT-2026-0001';
      const [existingTicket] = await tx
        .select()
        .from(schema.supportTickets)
        .where(
          and(
            eq(schema.supportTickets.tenantId, tenantAId),
            eq(schema.supportTickets.ticketNumber, sampleTicketNumber),
          ),
        )
        .limit(1);

      let sampleTicketId = existingTicket?.id ?? '';
      if (!existingTicket) {
        const [createdTicket] = await tx
          .insert(schema.supportTickets)
          .values({
            tenantId: tenantAId,
            ticketNumber: sampleTicketNumber,
            category: 'BILLING_INVOICE',
            priority: 'HIGH',
            status: 'IN_PROGRESS',
            subject: 'Verify SSLCommerz VAT invoice line item breakdown',
            createdBy: clientOwnerUserId,
            assignedUserId: supportAgentUserId,
            relatedEntityType: 'invoice',
            relatedEntityId: paidInvoiceId,
          })
          .returning();
        if (!createdTicket) throw new Error('Failed seeding sample support ticket');
        sampleTicketId = createdTicket.id;

        await tx.insert(schema.supportMessages).values([
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            senderUserId: clientOwnerUserId,
            isInternalNote: false,
            body: 'Could your billing team verify our monthly Growth plan invoice receipt and VAT breakdown?',
          },
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            senderUserId: supportAgentUserId,
            isInternalNote: true,
            body: 'INTERNAL: Checked SSLCommerz IPN payload with Finance; transaction ref OPX-PAY-SEED-VALID01 cleared cleanly.',
          },
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            senderUserId: supportAgentUserId,
            isInternalNote: false,
            body: 'Hello! We confirmed your payment receipt and official BDT PDF breakdown are verified in our ledger.',
          },
        ]);

        await tx.insert(schema.ticketEvents).values([
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            actorUserId: clientOwnerUserId,
            eventType: 'CREATED',
            metadata: { ticketNumber: sampleTicketNumber },
          },
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            actorUserId: supportAgentUserId,
            eventType: 'ASSIGNED',
            metadata: { assignedUserId: supportAgentUserId },
          },
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            actorUserId: supportAgentUserId,
            eventType: 'INTERNAL_NOTE_ADDED',
            metadata: { isInternalNote: true },
          },
          {
            tenantId: tenantAId,
            ticketId: sampleTicketId,
            actorUserId: supportAgentUserId,
            eventType: 'PUBLIC_REPLY_ADDED',
            metadata: { isInternalNote: false },
          },
        ]);

        await tx.insert(schema.slaEvents).values({
          tenantId: tenantAId,
          policyId: supportSlaPolicyId,
          entityType: 'support_ticket',
          entityId: sampleTicketId,
          eventType: 'STARTED',
          elapsedBusinessMinutes: 0,
          actorUserId: clientOwnerUserId,
        });
      }

      return {
        supportAgentUserId,
        clientStaffUserId,
        clientFinanceUserId,
        sampleTicketId,
        sampleTicketNumber,
        supportSlaPolicyId,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 17 data');
  }
  const res = await seedPhase17PortalSupport(url);
  console.log('Seeded Phase 17 portal & support data:', res);
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runCli().catch((err) => {
    console.error('Failed seeding Phase 17 data:', err);
    process.exit(1);
  });
}
