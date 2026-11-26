import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { sanitizeKnowledgeMarkdown } from '@operix/contracts';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase04Reference } from './phase04-reference.seed.js';

export interface SeededPhase12Result {
  teamIds: string[];
  employeeIdsByEmail: Record<string, string>;
  knowledgeCategoryIds: string[];
  knowledgeArticleIds: string[];
  workflowIds: string[];
}

export async function seedPhase12AutomationKnowledge(
  connectionString: string,
): Promise<SeededPhase12Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 12 seeds must never run in production');
  }

  await seedPhase04Reference(connectionString);
  const {
    ownerUserId,
    opsManagerUserId,
    execUserId,
    salesUserId,
    tenantAId,
  } = await seedDevAuthUsers(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      // 1. Seed DB-085 teams
      const [existingTeam] = await tx
        .select({ id: schema.teams.id })
        .from(schema.teams)
        .where(sql`lower(${schema.teams.name}) = 'dhaka operations desk'`)
        .limit(1);

      let teamId = existingTeam?.id;
      if (!teamId) {
        const [createdTeam] = await tx
          .insert(schema.teams)
          .values({
            name: 'Dhaka Operations Desk',
            leadUserId: opsManagerUserId,
            isActive: true,
          })
          .returning({ id: schema.teams.id });
        if (!createdTeam) throw new Error('Failed seeding default operations team');
        teamId = createdTeam.id;
      }

      // 2. Seed DB-086 employees for staff accounts (enables API-138 acknowledgments)
      const staffEmployees = [
        {
          email: 'owner@local.operixbd.com',
          userId: ownerUserId,
          employeeCode: 'OPX-EMP-001',
          department: 'Executive',
          jobTitle: 'Platform Owner',
          managerUserId: null as string | null,
        },
        {
          email: 'ops@local.operixbd.com',
          userId: opsManagerUserId,
          employeeCode: 'OPX-EMP-002',
          department: 'Operations',
          jobTitle: 'Operations Manager',
          managerUserId: ownerUserId,
        },
        {
          email: 'exec@local.operixbd.com',
          userId: execUserId,
          employeeCode: 'OPX-EMP-003',
          department: 'Operations',
          jobTitle: 'Operations Executive',
          managerUserId: opsManagerUserId,
        },
        {
          email: 'sales@local.operixbd.com',
          userId: salesUserId,
          employeeCode: 'OPX-EMP-004',
          department: 'Growth',
          jobTitle: 'Sales Executive',
          managerUserId: ownerUserId,
        },
      ];

      const employeeIdsByEmail: Record<string, string> = {};
      for (const emp of staffEmployees) {
        const [existingEmp] = await tx
          .select({ id: schema.employees.id })
          .from(schema.employees)
          .where(eq(schema.employees.userId, emp.userId))
          .limit(1);
        if (existingEmp) {
          employeeIdsByEmail[emp.email] = existingEmp.id;
        } else {
          const [createdEmp] = await tx
            .insert(schema.employees)
            .values({
              userId: emp.userId,
              employeeCode: emp.employeeCode,
              department: emp.department,
              jobTitle: emp.jobTitle,
              managerUserId: emp.managerUserId,
              employmentStatus: 'ACTIVE',
              joinedOn: '2026-01-01',
            })
            .returning({ id: schema.employees.id });
          if (!createdEmp) throw new Error(`Failed seeding employee ${emp.employeeCode}`);
          employeeIdsByEmail[emp.email] = createdEmp.id;
        }
      }

      // 3. Opt Dhaka Style Hub (tenantAId) into supervised AI suggestions while preserving PII redaction
      await tx
        .update(schema.tenantSettings)
        .set({ aiEnabled: true, aiPiiRedaction: true, updatedBy: ownerUserId })
        .where(eq(schema.tenantSettings.tenantId, tenantAId));

      // 4. Knowledge Categories (INTERNAL_ONLY + TENANT_SHARED)
      async function ensureCategory(
        tenantIdVal: string | null,
        name: string,
        visibility: 'INTERNAL_ONLY' | 'TENANT_SHARED',
        sortOrder: number,
      ): Promise<string> {
        const [found] = await tx
          .select({ id: schema.knowledgeCategories.id })
          .from(schema.knowledgeCategories)
          .where(
            and(
              tenantIdVal === null
                ? isNull(schema.knowledgeCategories.tenantId)
                : eq(schema.knowledgeCategories.tenantId, tenantIdVal),
              eq(schema.knowledgeCategories.name, name),
            ),
          )
          .limit(1);
        if (found) return found.id;
        const [created] = await tx
          .insert(schema.knowledgeCategories)
          .values({ tenantId: tenantIdVal, name, visibility, sortOrder })
          .returning({ id: schema.knowledgeCategories.id });
        if (!created) throw new Error(`Failed seeding knowledge category ${name}`);
        return created.id;
      }

      const opsSopCatId = await ensureCategory(null, 'Operations & Courier SOPs', 'INTERNAL_ONLY', 1);
      const sellerFaqCatId = await ensureCategory(
        tenantAId,
        'Delivery & Return Policies',
        'TENANT_SHARED',
        1,
      );

      // 5. Knowledge Articles + Versions (TSVECTOR simple dict for Bangla + English)
      async function ensureArticle(params: {
        tenantIdVal: string | null;
        categoryId: string;
        title: string;
        visibility: 'INTERNAL_ONLY' | 'TENANT_SHARED';
        status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
        requiresAcknowledgment: boolean;
        reviewDueAt: string | null;
        bodyMarkdown: string;
        tags: string[];
      }): Promise<string> {
        const [existing] = await tx
          .select({ id: schema.knowledgeArticles.id })
          .from(schema.knowledgeArticles)
          .where(
            and(
              params.tenantIdVal === null
                ? isNull(schema.knowledgeArticles.tenantId)
                : eq(schema.knowledgeArticles.tenantId, params.tenantIdVal),
              eq(schema.knowledgeArticles.title, params.title),
            ),
          )
          .limit(1);
        if (existing) return existing.id;

        const cleanBody = sanitizeKnowledgeMarkdown(params.bodyMarkdown);
        const [article] = await tx
          .insert(schema.knowledgeArticles)
          .values({
            tenantId: params.tenantIdVal,
            categoryId: params.categoryId,
            title: params.title,
            visibility: params.visibility,
            status: params.status,
            requiresAcknowledgment: params.requiresAcknowledgment,
            reviewDueAt: params.reviewDueAt,
            createdBy: opsManagerUserId,
          })
          .returning({ id: schema.knowledgeArticles.id });
        if (!article) throw new Error(`Failed seeding KB article ${params.title}`);

        const searchDoc = `${params.title} ${params.tags.join(' ')} ${cleanBody}`;
        const [version] = await tx
          .insert(schema.knowledgeVersions)
          .values({
            tenantId: params.tenantIdVal,
            articleId: article.id,
            version: 1,
            bodyMarkdown: cleanBody,
            tags: params.tags,
            searchVector: sql`to_tsvector('simple', ${searchDoc})`,
            publishedBy: opsManagerUserId,
          })
          .returning({ id: schema.knowledgeVersions.id });
        if (!version) throw new Error(`Failed seeding KB version for ${params.title}`);

        await tx
          .update(schema.knowledgeArticles)
          .set({ currentVersionId: version.id })
          .where(eq(schema.knowledgeArticles.id, article.id));

        return article.id;
      }

      const a1 = await ensureArticle({
        tenantIdVal: null,
        categoryId: opsSopCatId,
        title: 'Steadfast COD Dispatch & UNKNOWN Reconciliation SOP',
        visibility: 'INTERNAL_ONLY',
        status: 'PUBLISHED',
        requiresAcknowledgment: true,
        reviewDueAt: '2026-12-31',
        tags: ['sop', 'steadfast', 'courier', 'unknown'],
        bodyMarkdown: [
          '## Standard Courier Booking & Timeout Protocol',
          '- Always verify customer phone & Dhaka/Outside-Dhaka zone before clicking **Book Courier**.',
          '- If Steadfast returns timeout/5xx and the parcel enters **UNKNOWN / Needs Reconciliation**, NEVER double-book blindly.',
          '- Click **Reconcile** (`status_by_invoice`) first so existing consignment IDs link cleanly.',
        ].join('\n'),
      });

      const a2 = await ensureArticle({
        tenantIdVal: null,
        categoryId: opsSopCatId,
        title: 'COD Call Script & High-RTO Escalation Guide',
        visibility: 'INTERNAL_ONLY',
        status: 'PUBLISHED',
        requiresAcknowledgment: false,
        reviewDueAt: '2025-12-31',
        tags: ['cod', 'verification', 'rto', 'escalation'],
        bodyMarkdown: [
          '## Verification Guidelines',
          '- Politely confirm recipient name, item quantity, and delivery fee in Bangla or English.',
          '- If buyer requests a reschedule, use **CALLBACK_REQUESTED** with exact Dhaka time.',
        ].join('\n'),
      });

      const a3 = await ensureArticle({
        tenantIdVal: tenantAId,
        categoryId: sellerFaqCatId,
        title: 'Dhaka & Nationwide Delivery Charges (ডেলিভারি চার্জ নীতিমালা)',
        visibility: 'TENANT_SHARED',
        status: 'PUBLISHED',
        requiresAcknowledgment: false,
        reviewDueAt: '2027-01-31',
        tags: ['delivery', 'charge', 'dhaka', 'courier'],
        bodyMarkdown: [
          '## ডেলিভারি চার্জ ও সময়সীমা',
          '- **ঢাকা মেট্রো:** ৬০ টাকা (২৪–৪৮ ঘণ্টার মধ্যে ডেলিভারি)।',
          '- **ঢাকার বাইরে সারাদেশ:** ১২০ টাকা (২–৪ কার্যদিবস)।',
          '- ২৪ ঘণ্টার পর অর্ডার কনফার্ম হলে স্ট্যান্ডার্ড কুরিয়ার ট্র্যাকিং লিংক এসএমএস ও ইনবক্সে পাঠানো হবে।',
        ].join('\n'),
      });

      const a4 = await ensureArticle({
        tenantIdVal: tenantAId,
        categoryId: sellerFaqCatId,
        title: 'Size Exchange & Return Policy (পণ্য পরিবর্তন ও রিটার্ন নিয়ম)',
        visibility: 'TENANT_SHARED',
        status: 'PUBLISHED',
        requiresAcknowledgment: false,
        reviewDueAt: '2027-02-28',
        tags: ['return', 'exchange', 'refund', 'size'],
        bodyMarkdown: [
          '## Size Mismatch & Damaged Product Returns',
          '- Customers can request a size exchange or return within **7 days** of delivery with unboxing photo proof.',
          '- Unpaid COD parcels returned before delivery (RTO) carry **৳ 0** cash refund.',
        ].join('\n'),
      });

      const a5 = await ensureArticle({
        tenantIdVal: tenantAId,
        categoryId: sellerFaqCatId,
        title: '2024 Eid Legacy Promo Shipping (Retired)',
        visibility: 'TENANT_SHARED',
        status: 'RETIRED',
        requiresAcknowledgment: false,
        reviewDueAt: null,
        tags: ['legacy', 'delivery', 'retired'],
        bodyMarkdown: 'Expired 2024 free shipping campaign. Do not suggest to buyers.',
      });

      // 6. Automation Workflow + ACTIVE v2 + sample DEAD_LETTERED run for Retry inspection
      const [existingWf] = await tx
        .select({ id: schema.automationWorkflows.id })
        .from(schema.automationWorkflows)
        .where(
          and(
            eq(schema.automationWorkflows.tenantId, tenantAId),
            eq(schema.automationWorkflows.name, 'Tag Delivery Charge Inquiries'),
          ),
        )
        .limit(1);

      let wfId = existingWf?.id;
      if (!wfId) {
        const [wf] = await tx
          .insert(schema.automationWorkflows)
          .values({
            tenantId: tenantAId,
            name: 'Tag Delivery Charge Inquiries',
            triggerEvent: 'conversation.inbound_received',
            isEnabled: true,
            createdBy: opsManagerUserId,
          })
          .returning({ id: schema.automationWorkflows.id });
        if (!wf) throw new Error('Failed seeding automation workflow');
        wfId = wf.id;

        const [v1] = await tx
          .insert(schema.automationVersions)
          .values({
            tenantId: tenantAId,
            workflowId: wfId,
            version: 1,
            status: 'ARCHIVED',
            definitionJson: {
              matchMode: 'AND',
              conditions: [{ field: 'messageText', operator: 'contains', value: 'delivery' }],
              actions: [{ type: 'ADD_TAG', config: { tag: 'delivery-inquiry' } }],
            },
            activatedBy: opsManagerUserId,
            activatedAt: new Date(Date.now() - 86_400_000),
          })
          .returning({ id: schema.automationVersions.id });
        if (!v1) throw new Error('Failed seeding workflow v1');

        const [v2] = await tx
          .insert(schema.automationVersions)
          .values({
            tenantId: tenantAId,
            workflowId: wfId,
            version: 2,
            status: 'ACTIVE',
            definitionJson: {
              matchMode: 'AND',
              conditions: [
                { field: 'messageText', operator: 'contains', value: 'delivery charge' },
                { field: 'isUnassigned', operator: 'equals', value: true },
              ],
              actions: [
                { type: 'ADD_TAG', config: { tag: 'delivery-inquiry' } },
                {
                  type: 'CREATE_FOLLOWUP',
                  config: { note: 'Respond with Dhaka/Outside-Dhaka courier chart within 10m' },
                },
              ],
            },
            activatedBy: opsManagerUserId,
            activatedAt: new Date(),
          })
          .returning({ id: schema.automationVersions.id });
        if (!v2) throw new Error('Failed seeding workflow v2');

        await tx
          .update(schema.automationWorkflows)
          .set({ activeVersionId: v2.id })
          .where(eq(schema.automationWorkflows.id, wfId));

        const [deadRun] = await tx
          .insert(schema.automationRuns)
          .values({
            tenantId: tenantAId,
            workflowVersionId: v2.id,
            triggerEventId: '00000000-0000-4000-8000-000000001201',
            depth: 1,
            status: 'DEAD_LETTERED',
            inputSnapshot: {
              messageText: 'Bhai Dhaka delivery charge koto?',
              isUnassigned: true,
              simulatedOutage: true,
            },
            errorMessage: 'Downstream follow-up queue temporarily unavailable',
            finishedAt: new Date(),
          })
          .returning({ id: schema.automationRuns.id });
        if (deadRun) {
          await tx.insert(schema.automationRunSteps).values([
            {
              tenantId: tenantAId,
              runId: deadRun.id,
              stepIndex: 0,
              actionType: 'ADD_TAG',
              status: 'SUCCEEDED',
              outputSnapshot: { tag: 'delivery-inquiry' },
            },
            {
              tenantId: tenantAId,
              runId: deadRun.id,
              stepIndex: 1,
              actionType: 'CREATE_FOLLOWUP',
              status: 'FAILED',
              errorMessage: 'Downstream follow-up queue temporarily unavailable',
            },
          ]);
        }
      }

      return {
        teamIds: [teamId],
        employeeIdsByEmail,
        knowledgeCategoryIds: [opsSopCatId, sellerFaqCatId],
        knowledgeArticleIds: [a1, a2, a3, a4, a5],
        workflowIds: [wfId],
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
  const res = await seedPhase12AutomationKnowledge(url);
  console.log('Seeded Phase 12 Automation, Knowledge & AI fixtures:', res);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 12 seed failed:', err);
    process.exit(1);
  });
}
