import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PasswordService } from '../../../modules/auth/password.service.js';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase06Inbox } from './phase06-inbox.seed.js';
import { seedPhase10Verification } from './phase10-verification.seed.js';
import { seedPhase13WorkforceTasks } from './phase13-workforce-tasks.seed.js';
import { seedRbacCatalog } from './rbac.seed.js';

export interface SeededPhase14Result {
  qaReviewerUserId: string;
  qaReviewerEmployeeId: string;
  templateIds: string[];
  checklistIds: string[];
  slaPolicyIds: string[];
  reviewIds: string[];
}

export async function seedPhase14QualitySla(
  connectionString: string,
): Promise<SeededPhase14Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 14 seeds must never run in production');
  }

  const { opsManagerUserId, execUserId, ownerUserId, tenantAId } =
    await seedDevAuthUsers(connectionString);
  const { teamId, teamLeadUserId } = await seedPhase13WorkforceTasks(connectionString);
  const { conversationIds } = await seedPhase06Inbox(connectionString);
  const { verificationTaskIds } = await seedPhase10Verification(connectionString);
  const { rolesByCode } = await seedRbacCatalog(connectionString);

  const passwordHash = await new PasswordService().hash('OperixDev#2026');
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      // 1. Ensure QA Reviewer user (`qa@local.operixbd.com`, no forced MFA)
      const qaEmail = 'qa@local.operixbd.com';
      const [existingQa] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(sql`LOWER(${schema.users.email}) = ${qaEmail}`)
        .limit(1);

      let qaReviewerUserId = existingQa?.id;
      if (!qaReviewerUserId) {
        const [createdQa] = await tx
          .insert(schema.users)
          .values({
            email: qaEmail,
            fullName: 'Farhan Ahmed (QA Reviewer)',
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            isPlatformStaff: true,
          })
          .returning({ id: schema.users.id });
        if (!createdQa) {
          throw new Error('Failed seeding QA Reviewer user');
        }
        qaReviewerUserId = createdQa.id;
      }

      const qaRoleId = rolesByCode['QA_REVIEWER'];
      if (!qaRoleId) {
        throw new Error('Missing QA_REVIEWER role in catalog');
      }
      const existingQaRole = await tx
        .select({ id: schema.userRoles.id })
        .from(schema.userRoles)
        .where(
          sql`${schema.userRoles.userId} = ${qaReviewerUserId} AND ${schema.userRoles.roleId} = ${qaRoleId} AND ${schema.userRoles.tenantId} IS NULL`,
        )
        .limit(1);
      if (existingQaRole.length === 0) {
        await tx.insert(schema.userRoles).values({
          userId: qaReviewerUserId,
          roleId: qaRoleId,
          tenantId: null,
        });
      }

      const [existingQaEmp] = await tx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.userId, qaReviewerUserId))
        .limit(1);

      let qaReviewerEmployeeId = existingQaEmp?.id;
      if (!qaReviewerEmployeeId) {
        const [createdEmp] = await tx
          .insert(schema.employees)
          .values({
            userId: qaReviewerUserId,
            employeeCode: 'OPX-EMP-006',
            department: 'Quality Assurance',
            jobTitle: 'Senior QA Reviewer',
            managerUserId: opsManagerUserId,
            employmentStatus: 'ACTIVE',
            joinedOn: '2026-02-01',
          })
          .returning({ id: schema.employees.id });
        if (!createdEmp) {
          throw new Error('Failed seeding QA Reviewer employee record');
        }
        qaReviewerEmployeeId = createdEmp.id;
      }

      await tx
        .insert(schema.teamMembers)
        .values({ teamId, employeeId: qaReviewerEmployeeId })
        .onConflictDoNothing({ target: [schema.teamMembers.teamId, schema.teamMembers.employeeId] });

      const [existingAssignment] = await tx
        .select({ id: schema.staffClientAssignments.id })
        .from(schema.staffClientAssignments)
        .where(
          and(
            eq(schema.staffClientAssignments.userId, qaReviewerUserId),
            eq(schema.staffClientAssignments.tenantId, tenantAId),
          ),
        )
        .limit(1);
      if (!existingAssignment) {
        await tx.insert(schema.staffClientAssignments).values({
          userId: qaReviewerUserId,
          tenantId: tenantAId,
          assignmentRole: 'QA_REVIEWER',
          isActive: true,
          assignedBy: ownerUserId,
        });
      }

      // 2. Seed Tenant A BD Holiday (Victory Day 2026-12-16) for SLA calendar verification
      await tx
        .insert(schema.tenantHolidays)
        .values({
          tenantId: tenantAId,
          holidayDate: '2026-12-16',
          name: 'Victory Day (Bangladesh)',
        })
        .onConflictDoNothing({
          target: [schema.tenantHolidays.tenantId, schema.tenantHolidays.holidayDate],
        });

      // 3. Seed QA Templates & Immutable Published Checklists (DB-094, DB-095)
      const templateIds: string[] = [];
      const checklistIds: string[] = [];

      const templateDefs = [
        {
          name: 'Messenger & WhatsApp Response Quality v1',
          reviewTarget: 'CONVERSATION',
          passThreshold: 80,
          criteria: [
            { key: 'greeting_tone', label: 'Warm Bengali/English greeting & respectful tone', maxScore: 25, criticalFail: false },
            { key: 'policy_accuracy', label: 'Accurate delivery charge & return policy quote', maxScore: 30, criticalFail: true },
            { key: 'product_clarity', label: 'Variant, stock, and price verified clearly', maxScore: 25, criticalFail: false },
            { key: 'next_step_cta', label: 'Clear order or COD follow-up confirmation', maxScore: 20, criticalFail: false },
          ],
        },
        {
          name: 'COD Verification Call Audit v1',
          reviewTarget: 'COD_CALL',
          passThreshold: 85,
          criteria: [
            { key: 'identity_confirm', label: 'Confirmed customer name & Dhaka/outside zone', maxScore: 30, criticalFail: true },
            { key: 'cod_total_repeat', label: 'Repeated exact BDT COD payable including delivery', maxScore: 35, criticalFail: true },
            { key: 'landmark_capture', label: 'Recorded clear delivery landmark & availability', maxScore: 35, criticalFail: false },
          ],
        },
      ] as const;

      for (const tpl of templateDefs) {
        const [existingTpl] = await tx
          .select({ id: schema.qaTemplates.id })
          .from(schema.qaTemplates)
          .where(
            and(
              eq(schema.qaTemplates.tenantId, tenantAId),
              eq(schema.qaTemplates.name, tpl.name),
            ),
          )
          .limit(1);

        let templateId = existingTpl?.id;
        if (!templateId) {
          const [createdTpl] = await tx
            .insert(schema.qaTemplates)
            .values({
              tenantId: tenantAId,
              name: tpl.name,
              reviewTarget: tpl.reviewTarget,
              isActive: true,
              createdBy: opsManagerUserId,
            })
            .returning({ id: schema.qaTemplates.id });
          if (!createdTpl) throw new Error(`Failed creating QA template ${tpl.name}`);
          templateId = createdTpl.id;
        }
        templateIds.push(templateId);

        const [existingChecklist] = await tx
          .select({ id: schema.qaChecklists.id })
          .from(schema.qaChecklists)
          .where(
            and(
              eq(schema.qaChecklists.templateId, templateId),
              eq(schema.qaChecklists.version, 1),
            ),
          )
          .limit(1);

        let checklistId = existingChecklist?.id;
        if (!checklistId) {
          const [createdChecklist] = await tx
            .insert(schema.qaChecklists)
            .values({
              tenantId: tenantAId,
              templateId,
              version: 1,
              criteria: [...tpl.criteria],
              passThreshold: tpl.passThreshold,
              isPublished: true,
            })
            .returning({ id: schema.qaChecklists.id });
          if (!createdChecklist) throw new Error(`Failed creating checklist v1 for ${tpl.name}`);
          checklistId = createdChecklist.id;
        }
        checklistIds.push(checklistId);
      }

      // 4. Seed SLA Policies (DB-098)
      const slaPolicyIds: string[] = [];
      const policyDefs = [
        { targetType: 'INBOX_FRT', priority: 'NORMAL' as const, frt: 15, rt: 120 },
        { targetType: 'INBOX_FRT', priority: 'HIGH' as const, frt: 10, rt: 60 },
        { targetType: 'INBOX_RT', priority: 'NORMAL' as const, frt: 15, rt: 180 },
        { targetType: 'COD_VERIFY', priority: 'HIGH' as const, frt: 20, rt: 90 },
      ];
      for (const p of policyDefs) {
        const [existingPolicy] = await tx
          .select({ id: schema.slaPolicies.id })
          .from(schema.slaPolicies)
          .where(
            and(
              eq(schema.slaPolicies.tenantId, tenantAId),
              eq(schema.slaPolicies.targetType, p.targetType),
              eq(schema.slaPolicies.priority, p.priority),
            ),
          )
          .limit(1);

        let policyId = existingPolicy?.id;
        if (!policyId) {
          const [createdPolicy] = await tx
            .insert(schema.slaPolicies)
            .values({
              tenantId: tenantAId,
              targetType: p.targetType,
              priority: p.priority,
              firstResponseMinutes: p.frt,
              resolutionMinutes: p.rt,
              useBusinessHours: true,
              isActive: true,
            })
            .returning({ id: schema.slaPolicies.id });
          if (!createdPolicy) throw new Error(`Failed seeding SLA policy ${p.targetType}`);
          policyId = createdPolicy.id;
        }
        slaPolicyIds.push(policyId);
      }

      // 5. Seed SLA Events (DB-099) for Tenant A conversations (deterministic clock baseline)
      const existingEvents = await tx
        .select({ id: schema.slaEvents.id })
        .from(schema.slaEvents)
        .where(eq(schema.slaEvents.tenantId, tenantAId))
        .limit(1);

      if (existingEvents.length === 0 && conversationIds.length > 0 && slaPolicyIds[0]) {
        const primaryConvoId = conversationIds[0]!;
        const secondaryConvoId = conversationIds[1] ?? conversationIds[0]!;
        const now = new Date();
        const startedTwoHoursAgo = new Date(now.getTime() - 120 * 60_000);
        const warningAtMinus30Min = new Date(now.getTime() - 30 * 60_000);
        const yesterdayStart = new Date(now.getTime() - 26 * 3600_000);
        const yesterdayMet = new Date(yesterdayStart.getTime() + 12 * 60_000);

        await tx.insert(schema.slaEvents).values([
          {
            tenantId: tenantAId,
            policyId: slaPolicyIds[0],
            entityType: 'conversation',
            entityId: primaryConvoId,
            eventType: 'STARTED',
            elapsedBusinessMinutes: 0,
            actorUserId: opsManagerUserId,
            occurredAt: yesterdayStart,
          },
          {
            tenantId: tenantAId,
            policyId: slaPolicyIds[0],
            entityType: 'conversation',
            entityId: primaryConvoId,
            eventType: 'MET',
            elapsedBusinessMinutes: 12,
            actorUserId: execUserId,
            occurredAt: yesterdayMet,
          },
          {
            tenantId: tenantAId,
            policyId: slaPolicyIds[1] ?? slaPolicyIds[0],
            entityType: 'conversation',
            entityId: secondaryConvoId,
            eventType: 'STARTED',
            elapsedBusinessMinutes: 0,
            actorUserId: opsManagerUserId,
            occurredAt: startedTwoHoursAgo,
          },
          {
            tenantId: tenantAId,
            policyId: slaPolicyIds[1] ?? slaPolicyIds[0],
            entityType: 'conversation',
            entityId: secondaryConvoId,
            eventType: 'WARNING',
            elapsedBusinessMinutes: 9,
            actorUserId: null,
            occurredAt: warningAtMinus30Min,
          },
        ]);
      }

      // 6. Seed Sample QA Reviews (DB-096, DB-097) — one failing (with linked rework task awaiting ack) & one passing
      const reviewIds: string[] = [];
      const existingReviews = await tx
        .select({ id: schema.qaReviews.id })
        .from(schema.qaReviews)
        .where(eq(schema.qaReviews.tenantId, tenantAId));

      if (existingReviews.length === 0 && checklistIds[0] && conversationIds[0]) {
        const [coachingTask] = await tx
          .insert(schema.tasks)
          .values({
            tenantId: tenantAId,
            title: 'QA Coaching: Disclose Outside-Dhaka delivery charge upfront',
            description:
              'Scored 68/100 on Messenger thread review. Review SOP for quoting BDT 130 outside-Dhaka charge before confirming.',
            taskType: 'QA_REWORK',
            priority: 'HIGH',
            status: 'OPEN',
            assignedUserId: execUserId,
            createdBy: qaReviewerUserId,
            relatedEntityType: 'conversation',
            relatedEntityId: conversationIds[0],
            dueAt: new Date(Date.now() + 24 * 3600_000),
          })
          .returning({ id: schema.tasks.id });

        const [failedReview] = await tx
          .insert(schema.qaReviews)
          .values({
            tenantId: tenantAId,
            checklistId: checklistIds[0],
            targetType: 'CONVERSATION',
            targetId: conversationIds[0],
            reviewedUserId: execUserId,
            reviewerUserId: qaReviewerUserId,
            totalScore: 68,
            passed: false,
            severity: 'HIGH',
            feedback:
              'Friendly greeting, however outside-Dhaka delivery fee (BDT 130) was omitted until customer asked twice.',
            reworkTaskId: coachingTask?.id ?? null,
          })
          .returning({ id: schema.qaReviews.id });

        if (failedReview) {
          reviewIds.push(failedReview.id);
          await tx.insert(schema.qaReviewItems).values([
            {
              tenantId: tenantAId,
              reviewId: failedReview.id,
              criterionKey: 'greeting_tone',
              score: 23,
              maxScore: 25,
              evidenceNote: 'Polite Assalamu Alaikum greeting.',
            },
            {
              tenantId: tenantAId,
              reviewId: failedReview.id,
              criterionKey: 'policy_accuracy',
              score: 10,
              maxScore: 30,
              evidenceNote: 'Forgot BDT 130 outside-Dhaka delivery disclosure initially.',
            },
            {
              tenantId: tenantAId,
              reviewId: failedReview.id,
              criterionKey: 'product_clarity',
              score: 20,
              maxScore: 25,
              evidenceNote: 'Confirmed size & color correctly.',
            },
            {
              tenantId: tenantAId,
              reviewId: failedReview.id,
              criterionKey: 'next_step_cta',
              score: 15,
              maxScore: 20,
              evidenceNote: 'Requested address cleanly.',
            },
          ]);
        }

        if (checklistIds[1] && verificationTaskIds[0]) {
          const [passedReview] = await tx
            .insert(schema.qaReviews)
            .values({
              tenantId: tenantAId,
              checklistId: checklistIds[1],
              targetType: 'COD_CALL',
              targetId: verificationTaskIds[0],
              reviewedUserId: teamLeadUserId,
              reviewerUserId: qaReviewerUserId,
              totalScore: 95,
              passed: true,
              severity: 'LOW',
              feedback: 'Verified full COD amount and Mirpur 10 landmark clearly.',
              acknowledgedAt: new Date(),
            })
            .returning({ id: schema.qaReviews.id });

          if (passedReview) {
            reviewIds.push(passedReview.id);
            await tx.insert(schema.qaReviewItems).values([
              {
                tenantId: tenantAId,
                reviewId: passedReview.id,
                criterionKey: 'identity_confirm',
                score: 30,
                maxScore: 30,
                evidenceNote: 'Name and zone confirmed cleanly.',
              },
              {
                tenantId: tenantAId,
                reviewId: passedReview.id,
                criterionKey: 'cod_total_repeat',
                score: 35,
                maxScore: 35,
                evidenceNote: 'Total BDT repeated clearly.',
              },
              {
                tenantId: tenantAId,
                reviewId: passedReview.id,
                criterionKey: 'landmark_capture',
                score: 30,
                maxScore: 35,
                evidenceNote: 'Good landmark logged.',
              },
            ]);
          }
        }
      } else {
        reviewIds.push(...existingReviews.map((r) => r.id));
      }

      return {
        qaReviewerUserId,
        qaReviewerEmployeeId,
        templateIds,
        checklistIds,
        slaPolicyIds,
        reviewIds,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed Phase 14');
  }
  const res = await seedPhase14QualitySla(url);
  console.log('Seeded Phase 14 QA & SLA datasets:', res);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 14 seed failed:', err);
    process.exit(1);
  });
}
