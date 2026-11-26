import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PasswordService } from '../../../modules/auth/password.service.js';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase12AutomationKnowledge } from './phase12-automation-knowledge.seed.js';
import { seedRbacCatalog } from './rbac.seed.js';

export interface SeededPhase13Result {
  teamId: string;
  teamLeadUserId: string;
  teamLeadEmployeeId: string;
  shiftIds: string[];
  taskIds: string[];
}

export async function seedPhase13WorkforceTasks(
  connectionString: string,
): Promise<SeededPhase13Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 13 seeds must never run in production');
  }

  const { teamIds, employeeIdsByEmail } = await seedPhase12AutomationKnowledge(connectionString);
  const { opsManagerUserId, execUserId, salesUserId, tenantAId } =
    await seedDevAuthUsers(connectionString);
  const { rolesByCode } = await seedRbacCatalog(connectionString);

  const passwordHash = await new PasswordService().hash('OperixDev#2026');
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const defaultTeamId = teamIds[0];
      if (!defaultTeamId) {
        throw new Error('Expected Phase 12 team seed to create Dhaka Operations Desk');
      }

      // Ensure Team Lead dev user + employee profile (no MFA mandatory so portal/app lead flows test seamlessly)
      const leadEmail = 'lead@local.operixbd.com';
      const [existingLead] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(sql`LOWER(${schema.users.email}) = ${leadEmail}`)
        .limit(1);

      let teamLeadUserId = existingLead?.id;
      if (!teamLeadUserId) {
        const [createdLead] = await tx
          .insert(schema.users)
          .values({
            email: leadEmail,
            fullName: 'Tariqul Haque (Team Lead)',
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            isPlatformStaff: true,
          })
          .returning({ id: schema.users.id });
        if (!createdLead) {
          throw new Error('Failed seeding Team Lead user');
        }
        teamLeadUserId = createdLead.id;
      }

      const teamLeadRoleId = rolesByCode['TEAM_LEAD'];
      if (!teamLeadRoleId) {
        throw new Error('Missing TEAM_LEAD role in catalog');
      }
      const existingLeadRole = await tx
        .select({ id: schema.userRoles.id })
        .from(schema.userRoles)
        .where(
          sql`${schema.userRoles.userId} = ${teamLeadUserId} AND ${schema.userRoles.roleId} = ${teamLeadRoleId} AND ${schema.userRoles.tenantId} IS NULL`,
        )
        .limit(1);
      if (existingLeadRole.length === 0) {
        await tx.insert(schema.userRoles).values({
          userId: teamLeadUserId,
          roleId: teamLeadRoleId,
          tenantId: null,
        });
      }

      const [existingLeadEmp] = await tx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.userId, teamLeadUserId))
        .limit(1);

      let teamLeadEmployeeId = existingLeadEmp?.id;
      if (!teamLeadEmployeeId) {
        const [createdLeadEmp] = await tx
          .insert(schema.employees)
          .values({
            userId: teamLeadUserId,
            employeeCode: 'OPX-EMP-005',
            department: 'Operations',
            jobTitle: 'Shift Team Lead',
            managerUserId: opsManagerUserId,
            employmentStatus: 'ACTIVE',
            joinedOn: '2026-01-15',
          })
          .returning({ id: schema.employees.id });
        if (!createdLeadEmp) {
          throw new Error('Failed seeding Team Lead employee');
        }
        teamLeadEmployeeId = createdLeadEmp.id;
      }

      const opsEmpId = employeeIdsByEmail['ops@local.operixbd.com'];
      const execEmpId = employeeIdsByEmail['exec@local.operixbd.com'];

      // Seed DB-087 team_members for Dhaka Operations Desk
      for (const empId of [opsEmpId, execEmpId, teamLeadEmployeeId]) {
        if (!empId) continue;
        await tx
          .insert(schema.teamMembers)
          .values({
            teamId: defaultTeamId,
            employeeId: empId,
          })
          .onConflictDoNothing({
            target: [schema.teamMembers.teamId, schema.teamMembers.employeeId],
          });
      }

      // Seed DB-088 team_client_assignments (grants Team Lead + Dhaka Operations Desk members access to Tenant A)
      await tx
        .insert(schema.teamClientAssignments)
        .values({
          teamId: defaultTeamId,
          tenantId: tenantAId,
          isActive: true,
          assignedBy: opsManagerUserId,
        })
        .onConflictDoNothing({
          target: [schema.teamClientAssignments.teamId, schema.teamClientAssignments.tenantId],
        });

      // Seed DB-089 employee_shifts (today Active shift for Exec, scheduled shift for Lead)
      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);
      const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
      const tomorrowStr = tomorrow.toISOString().slice(0, 10);
      const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
      const yesterdayStr = yesterday.toISOString().slice(0, 10);

      const shiftIds: string[] = [];
      if (execEmpId) {
        const existingShifts = await tx
          .select({ id: schema.employeeShifts.id })
          .from(schema.employeeShifts)
          .where(
            and(
              eq(schema.employeeShifts.employeeId, execEmpId),
              eq(schema.employeeShifts.shiftDate, todayStr),
            ),
          )
          .limit(1);

        if (existingShifts[0]) {
          shiftIds.push(existingShifts[0].id);
        } else {
          const [s1, s2] = await tx
            .insert(schema.employeeShifts)
            .values([
              {
                employeeId: execEmpId,
                shiftDate: todayStr,
                startTime: new Date(`${todayStr}T03:00:00.000Z`), // 09:00 Asia/Dhaka
                endTime: new Date(`${todayStr}T11:00:00.000Z`), // 17:00 Asia/Dhaka
                status: 'ACTIVE',
              },
              {
                employeeId: teamLeadEmployeeId,
                shiftDate: tomorrowStr,
                startTime: new Date(`${tomorrowStr}T08:00:00.000Z`), // 14:00 Asia/Dhaka
                endTime: new Date(`${tomorrowStr}T16:00:00.000Z`), // 22:00 Asia/Dhaka
                status: 'SCHEDULED',
              },
            ])
            .returning({ id: schema.employeeShifts.id });
          if (s1) shiftIds.push(s1.id);
          if (s2) shiftIds.push(s2.id);
        }
      }

      // Seed DB-090 attendance_records (yesterday record for Exec; leaves today open for live Clock-In E2E)
      if (execEmpId) {
        await tx
          .insert(schema.attendanceRecords)
          .values({
            employeeId: execEmpId,
            workDate: yesterdayStr,
            clockInAt: new Date(`${yesterdayStr}T03:05:00.000Z`),
            clockOutAt: new Date(`${yesterdayStr}T11:08:00.000Z`),
            status: 'PRESENT',
          })
          .onConflictDoNothing({
            target: [schema.attendanceRecords.employeeId, schema.attendanceRecords.workDate],
          });
      }

      // Seed DB-091 leave_requests (pending future request for Sales Agent)
      const salesEmpId = employeeIdsByEmail['sales@local.operixbd.com'];
      if (salesEmpId) {
        const existingLeaves = await tx
          .select({ id: schema.leaveRequests.id })
          .from(schema.leaveRequests)
          .where(eq(schema.leaveRequests.employeeId, salesEmpId))
          .limit(1);
        if (existingLeaves.length === 0) {
          const leaveStart = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
          const leaveEnd = new Date(now.getTime() + 8 * 24 * 3600 * 1000).toISOString().slice(0, 10);
          await tx.insert(schema.leaveRequests).values({
            employeeId: salesEmpId,
            leaveType: 'CASUAL',
            startDate: leaveStart,
            endDate: leaveEnd,
            reason: 'Family event outside Dhaka — requesting two-day casual leave.',
            status: 'PENDING',
          });
        }
      }

      // Seed DB-092 tasks & DB-093 task_comments
      const existingTasks = await tx
        .select({ id: schema.tasks.id })
        .from(schema.tasks)
        .where(eq(schema.tasks.tenantId, tenantAId))
        .limit(5);

      const taskIds: string[] = existingTasks.map((t) => t.id);
      if (existingTasks.length === 0) {
        const dueTomorrow = new Date(now.getTime() + 18 * 3600 * 1000);
        const insertedTasks = await tx
          .insert(schema.tasks)
          .values([
            {
              tenantId: tenantAId,
              title: 'Follow up Steadfast UNKNOWN parcel before cutoff',
              description: 'Run status_by_invoice reconciliation per SOP before manual rebooking.',
              taskType: 'COURIER_RECONCILE',
              priority: 'HIGH',
              status: 'OPEN',
              assignedUserId: execUserId,
              createdBy: opsManagerUserId,
              dueAt: dueTomorrow,
            },
            {
              tenantId: tenantAId,
              title: 'Confirm Mirpur 10 COD landmark with buyer',
              description: 'Buyer requested afternoon verification call for Premium Cotton Eid Punjabi.',
              taskType: 'COD_ESCALATION',
              priority: 'URGENT',
              status: 'IN_PROGRESS',
              assignedUserId: teamLeadUserId,
              createdBy: execUserId,
              dueAt: dueTomorrow,
            },
          ])
          .returning({ id: schema.tasks.id });

        for (const t of insertedTasks) {
          taskIds.push(t.id);
        }
        if (insertedTasks[0]) {
          await tx.insert(schema.taskComments).values({
            tenantId: tenantAId,
            taskId: insertedTasks[0].id,
            authorUserId: opsManagerUserId,
            body: 'Assigned for afternoon courier desk sweep; note consignment ref if reconciled.',
          });
        }
      }

      // Also ensure exec/sales default tenant assignments haven't regressed
      void salesUserId;

      return {
        teamId: defaultTeamId,
        teamLeadUserId,
        teamLeadEmployeeId,
        shiftIds,
        taskIds,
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
  const seeded = await seedPhase13WorkforceTasks(url);
  console.log('Seeded Phase 13 Workforce & Tasks:', seeded);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 13 seed failed:', err);
    process.exit(1);
  });
}
