import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { resolveLocalStorageRootDir } from '../../../core/storage/storage.service.js';
import { InvoicePdfGenerator } from '../../../modules/finance/invoice-pdf.generator.js';
import * as schema from '../schema/index.js';
import { seedDevTenants } from './dev-tenants.seed.js';
import { seedPhase14QualitySla } from './phase14-quality-sla.seed.js';

export interface SeededPhase16Result {
  paidInvoiceId: string;
  dueInvoiceId: string;
  submittedExpenseId: string;
  salaryRecordId: string;
  vendorIds: string[];
}

export async function seedPhase16Finance(
  connectionString: string,
): Promise<SeededPhase16Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 16 seeds must never run in production');
  }

  await seedPhase14QualitySla(connectionString);
  const { tenantAId } = await seedDevTenants(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });
  const pdfGen = new InvoicePdfGenerator();

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const [tenantA] = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantAId))
        .limit(1);
      if (!tenantA) {
        throw new Error('Phase 16 seed requires seeded tenantA');
      }

      const [subA] = await tx
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.tenantId, tenantA.id))
        .limit(1);

      const userRows = await tx.select().from(schema.users);
      const ownerUser = userRows.find((u) => u.email.toLowerCase() === 'owner@local.operixbd.com');
      const opsUser = userRows.find((u) => u.email.toLowerCase() === 'ops@local.operixbd.com');
      const financeUser = userRows.find(
        (u) => u.email.toLowerCase() === 'finance@local.operixbd.com',
      );
      if (!ownerUser || !opsUser || !financeUser) {
        throw new Error('Phase 16 seed requires dev owner, ops, and finance users');
      }

      const [existingEmp] = await tx.select().from(schema.employees).limit(1);
      if (!existingEmp) {
        throw new Error('Phase 16 seed requires seeded employees from Phase 13');
      }

      const categoryRows = await tx.select().from(schema.expenseCategories);
      const infraCat = categoryRows.find((c) => c.code === 'INFRASTRUCTURE') ?? categoryRows[0];
      const miscCat = categoryRows.find((c) => c.code === 'MISC_OPS') ?? categoryRows[0];
      if (!infraCat || !miscCat) {
        throw new Error('Phase 16 seed requires default expense categories');
      }

      const vendorIds: string[] = [];
      for (const vDef of [
        {
          name: 'Cloudflare R2 & Compute BD',
          contactPhone: '+8801711002200',
          email: 'billing@cloudflare-vendor.example.com',
          taxId: 'BIN-001122334-0101',
        },
        {
          name: 'Dhaka Fiber & Utility Services',
          contactPhone: '+8801811003300',
          email: 'accounts@dhakafiber.example.com',
          taxId: 'BIN-009988776-0102',
        },
      ]) {
        const [existingV] = await tx
          .select()
          .from(schema.vendors)
          .where(eq(schema.vendors.name, vDef.name))
          .limit(1);
        if (existingV) {
          vendorIds.push(existingV.id);
        } else {
          const [createdV] = await tx
            .insert(schema.vendors)
            .values(vDef)
            .returning({ id: schema.vendors.id });
          if (createdV) vendorIds.push(createdV.id);
        }
      }

      const storageRoot = resolveLocalStorageRootDir();
      const savePdfLocally = async (objectKey: string, pdfBuf: Buffer) => {
        const fullPath = path.resolve(storageRoot, objectKey);
        await mkdir(path.dirname(fullPath), { recursive: true });
        await writeFile(fullPath, pdfBuf);
        await writeFile(
          `${fullPath}.meta.json`,
          JSON.stringify({ mimeType: 'application/pdf', sizeBytes: pdfBuf.byteLength }),
          'utf8',
        );
      };

      const now = new Date();
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400 * 1000);
      const inSevenDays = new Date(now.getTime() + 7 * 86400 * 1000);

      let paidInvoiceId = '';
      const [existingPaid] = await tx
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.invoiceNumber, 'OPX-INV-202611-SEED01'))
        .limit(1);
      if (existingPaid) {
        paidInvoiceId = existingPaid.id;
      } else {
        const pdfKey = `tenants/${tenantA.id}/invoices/${randomUUID()}-OPX-INV-202611-SEED01.pdf`;
        const pdfBuf = await pdfGen.generate({
          invoiceNumber: 'OPX-INV-202611-SEED01',
          tenantName: tenantA.name,
          status: 'PAID',
          currency: 'BDT',
          issuedAt: thirtyDaysAgo,
          dueAt: thirtyDaysAgo,
          billingPeriodStart: thirtyDaysAgo,
          billingPeriodEnd: now,
          subtotalMinor: 1_450_000,
          discountMinor: 0,
          taxMinor: 0,
          totalMinor: 1_450_000,
          amountPaidMinor: 1_450_000,
          items: [
            {
              description: 'Growth Operations Monthly Plan',
              quantity: 1,
              unitPriceMinor: 1_450_000,
              lineTotalMinor: 1_450_000,
            },
          ],
        });
        await savePdfLocally(pdfKey, pdfBuf);

        const [inv1] = await tx
          .insert(schema.invoices)
          .values({
            tenantId: tenantA.id,
            subscriptionId: subA?.id ?? null,
            invoiceNumber: 'OPX-INV-202611-SEED01',
            status: 'PAID',
            currency: 'BDT',
            subtotalMinor: 1_450_000,
            taxMinor: 0,
            discountMinor: 0,
            totalMinor: 1_450_000,
            amountPaidMinor: 1_450_000,
            billingPeriodStart: thirtyDaysAgo,
            billingPeriodEnd: now,
            issuedAt: thirtyDaysAgo,
            dueAt: thirtyDaysAgo,
            pdfObjectKey: pdfKey,
            createdBy: financeUser.id,
          })
          .returning({ id: schema.invoices.id });
        if (!inv1) throw new Error('Failed inserting paid seed invoice');
        paidInvoiceId = inv1.id;

        await tx.insert(schema.invoiceItems).values({
          tenantId: tenantA.id,
          invoiceId: inv1.id,
          description: 'Growth Operations Monthly Plan',
          quantity: 1,
          unitPriceMinor: 1_450_000,
          lineTotalMinor: 1_450_000,
        });

        await tx.insert(schema.payments).values({
          tenantId: tenantA.id,
          invoiceId: inv1.id,
          provider: 'SSLCOMMERZ',
          providerReference: 'OPX-PAY-SEED-VALID01',
          amountMinor: 1_450_000,
          currency: 'BDT',
          status: 'VALIDATED',
          paidAt: thirtyDaysAgo,
          rawMetadata: { seeded: true, valId: 'SEED-VAL-01' },
        });
      }

      let dueInvoiceId = '';
      const [existingDue] = await tx
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.invoiceNumber, 'OPX-INV-202611-SEED02'))
        .limit(1);
      if (existingDue) {
        dueInvoiceId = existingDue.id;
      } else {
        const pdfKey = `tenants/${tenantA.id}/invoices/${randomUUID()}-OPX-INV-202611-SEED02.pdf`;
        const pdfBuf = await pdfGen.generate({
          invoiceNumber: 'OPX-INV-202611-SEED02',
          tenantName: tenantA.name,
          status: 'ISSUED',
          currency: 'BDT',
          issuedAt: now,
          dueAt: inSevenDays,
          billingPeriodStart: now,
          billingPeriodEnd: new Date(now.getTime() + 30 * 86400 * 1000),
          subtotalMinor: 1_475_000,
          discountMinor: 0,
          taxMinor: 0,
          totalMinor: 1_475_000,
          amountPaidMinor: 0,
          items: [
            {
              description: 'Growth Operations Renewal Cycle',
              quantity: 1,
              unitPriceMinor: 1_450_000,
              lineTotalMinor: 1_450_000,
            },
            {
              description: 'Dedicated COD Verification Add-on',
              quantity: 1,
              unitPriceMinor: 25_000,
              lineTotalMinor: 25_000,
            },
          ],
        });
        await savePdfLocally(pdfKey, pdfBuf);

        const [inv2] = await tx
          .insert(schema.invoices)
          .values({
            tenantId: tenantA.id,
            subscriptionId: subA?.id ?? null,
            invoiceNumber: 'OPX-INV-202611-SEED02',
            status: 'ISSUED',
            currency: 'BDT',
            subtotalMinor: 1_475_000,
            taxMinor: 0,
            discountMinor: 0,
            totalMinor: 1_475_000,
            amountPaidMinor: 0,
            billingPeriodStart: now,
            billingPeriodEnd: new Date(now.getTime() + 30 * 86400 * 1000),
            issuedAt: now,
            dueAt: inSevenDays,
            pdfObjectKey: pdfKey,
            createdBy: financeUser.id,
          })
          .returning({ id: schema.invoices.id });
        if (!inv2) throw new Error('Failed inserting due seed invoice');
        dueInvoiceId = inv2.id;

        await tx.insert(schema.invoiceItems).values([
          {
            tenantId: tenantA.id,
            invoiceId: inv2.id,
            description: 'Growth Operations Renewal Cycle',
            quantity: 1,
            unitPriceMinor: 1_450_000,
            lineTotalMinor: 1_450_000,
          },
          {
            tenantId: tenantA.id,
            invoiceId: inv2.id,
            description: 'Dedicated COD Verification Add-on',
            quantity: 1,
            unitPriceMinor: 25_000,
            lineTotalMinor: 25_000,
          },
        ]);
      }

      const todayStr = now.toISOString().slice(0, 10);
      const monthStr = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;

      const [existingApprovedExp] = await tx
        .select()
        .from(schema.expenses)
        .where(eq(schema.expenses.description, 'Dedicated Meta Webhook & SMS Allocation (Dhaka Style Hub)'))
        .limit(1);
      if (!existingApprovedExp) {
        await tx.insert(schema.expenses).values({
          categoryId: miscCat.id,
          vendorId: vendorIds[1] ?? null,
          allocatedTenantId: tenantA.id,
          description: 'Dedicated Meta Webhook & SMS Allocation (Dhaka Style Hub)',
          amountMinor: 45_000,
          currency: 'BDT',
          incurredOn: todayStr,
          status: 'APPROVED',
          createdBy: opsUser.id,
          approvedBy: financeUser.id,
          approvedAt: now,
        });
      }

      let submittedExpenseId = '';
      const [existingSubmittedExp] = await tx
        .select()
        .from(schema.expenses)
        .where(eq(schema.expenses.description, 'PostgreSQL Cluster & R2 Object Storage Monthly Bill'))
        .limit(1);
      if (existingSubmittedExp) {
        submittedExpenseId = existingSubmittedExp.id;
      } else {
        const [subExp] = await tx
          .insert(schema.expenses)
          .values({
            categoryId: infraCat.id,
            vendorId: vendorIds[0] ?? null,
            allocatedTenantId: null,
            description: 'PostgreSQL Cluster & R2 Object Storage Monthly Bill',
            amountMinor: 120_000,
            currency: 'BDT',
            incurredOn: todayStr,
            status: 'SUBMITTED',
            createdBy: opsUser.id,
          })
          .returning({ id: schema.expenses.id });
        if (!subExp) throw new Error('Failed inserting submitted seed expense');
        submittedExpenseId = subExp.id;
      }

      let salaryRecordId = '';
      const [existingSalary] = await tx
        .select()
        .from(schema.salaryRecords)
        .where(
          and(
            eq(schema.salaryRecords.employeeId, existingEmp.id),
            eq(schema.salaryRecords.periodMonth, monthStr),
          ),
        )
        .limit(1);
      if (existingSalary) {
        salaryRecordId = existingSalary.id;
      } else {
        const [sal] = await tx
          .insert(schema.salaryRecords)
          .values({
            employeeId: existingEmp.id,
            periodMonth: monthStr,
            baseSalaryMinor: 3_500_000,
            bonusMinor: 250_000,
            deductionMinor: 0,
            netPayMinor: 3_750_000,
            status: 'APPROVED',
            createdBy: financeUser.id,
            approvedBy: ownerUser.id,
          })
          .returning({ id: schema.salaryRecords.id });
        if (!sal) throw new Error('Failed inserting seed salary record');
        salaryRecordId = sal.id;
      }

      return {
        paidInvoiceId,
        dueInvoiceId,
        submittedExpenseId,
        salaryRecordId,
        vendorIds,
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
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to run Phase 16 seed');
  }
  const seeded = await seedPhase16Finance(url);
  console.log('Seeded Phase 16 finance & billing data:', seeded);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 16 seed failed:', err);
    process.exit(1);
  });
}
