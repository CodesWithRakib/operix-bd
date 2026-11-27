import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  INVOICE_NUMBER_PREFIX,
  NOTIFICATIONS_QUEUE,
} from '@operix/config';
import {
  canMutateInvoiceLineItems,
  computeInvoiceAdjustmentBalance,
  computeInvoiceTotals,
  isDistinctMakerChecker,
  type AdjustmentDto,
  type CreateAdjustmentDto,
  type CreateInvoiceDto,
  type FinanceApproverDto,
  type InvoiceDto,
  type InvoiceItemDto,
  type InvoicesQueryDto,
  type PaymentDto,
  type PaymentProvider,
  type UpdateInvoiceDraftDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { resolveStaffAccessibleTenantIds } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  financialAdjustments,
  invoiceItems,
  invoices,
  payments,
  roles,
  tenants,
  userRoles,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { InvoicePdfGenerator } from './invoice-pdf.generator.js';

function generateInvoiceNumber(now = new Date()): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `${INVOICE_NUMBER_PREFIX}-${ym}-${suffix}`;
}

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(InvoicePdfGenerator) private readonly pdfGenerator: InvoicePdfGenerator,
  ) {}

  private async hydrateInvoices(
    tx: OperixTx,
    rows: Array<{ inv: typeof invoices.$inferSelect; tenantName: string }>,
  ): Promise<InvoiceDto[]> {
    if (rows.length === 0) return [];
    const invoiceIds = rows.map((r) => r.inv.id);

    const itemRows = await tx
      .select()
      .from(invoiceItems)
      .where(inArray(invoiceItems.invoiceId, invoiceIds));

    const adjRows = await tx
      .select({
        adj: financialAdjustments,
      })
      .from(financialAdjustments)
      .where(inArray(financialAdjustments.invoiceId, invoiceIds))
      .orderBy(desc(financialAdjustments.createdAt));

    const payRows = await tx
      .select()
      .from(payments)
      .where(inArray(payments.invoiceId, invoiceIds))
      .orderBy(desc(payments.createdAt));

    const userIds = Array.from(
      new Set([
        ...adjRows.map((a) => a.adj.createdBy),
        ...adjRows.map((a) => a.adj.approvedBy),
      ]),
    );
    const userRows =
      userIds.length > 0
        ? await tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : [];
    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    const itemsByInv = new Map<string, InvoiceItemDto[]>();
    for (const item of itemRows) {
      const list = itemsByInv.get(item.invoiceId) ?? [];
      list.push({
        id: item.id,
        invoiceId: item.invoiceId,
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: Number(item.unitPriceMinor),
        lineTotalMinor: Number(item.lineTotalMinor),
      });
      itemsByInv.set(item.invoiceId, list);
    }

    const adjByInv = new Map<string, AdjustmentDto[]>();
    for (const { adj } of adjRows) {
      const list = adjByInv.get(adj.invoiceId) ?? [];
      list.push({
        id: adj.id,
        tenantId: adj.tenantId,
        invoiceId: adj.invoiceId,
        adjustmentType: adj.adjustmentType as AdjustmentDto['adjustmentType'],
        amountMinor: Number(adj.amountMinor),
        reason: adj.reason,
        createdBy: adj.createdBy,
        createdByName: userMap.get(adj.createdBy) ?? null,
        approvedBy: adj.approvedBy,
        approvedByName: userMap.get(adj.approvedBy) ?? null,
        createdAt: adj.createdAt.toISOString(),
      });
      adjByInv.set(adj.invoiceId, list);
    }

    const payByInv = new Map<string, PaymentDto[]>();
    for (const p of payRows) {
      const list = payByInv.get(p.invoiceId) ?? [];
      list.push({
        id: p.id,
        tenantId: p.tenantId,
        invoiceId: p.invoiceId,
        provider: p.provider as PaymentProvider,
        providerReference: p.providerReference,
        amountMinor: Number(p.amountMinor),
        currency: p.currency,
        status: p.status,
        proofObjectKey: p.proofObjectKey,
        proofDownloadUrl: p.proofObjectKey
          ? await this.storageService.createSignedDownloadUrl(p.proofObjectKey)
          : null,
        reconciledBy: p.reconciledBy,
        reconciledAt: p.reconciledAt ? p.reconciledAt.toISOString() : null,
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        rawMetadata: p.rawMetadata ?? null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      });
      payByInv.set(p.invoiceId, list);
    }

    return Promise.all(
      rows.map(async ({ inv, tenantName }) => {
        const items = itemsByInv.get(inv.id) ?? [];
        const adjustments = adjByInv.get(inv.id) ?? [];
        const invPayments = payByInv.get(inv.id) ?? [];
        const bal = computeInvoiceAdjustmentBalance({
          totalMinor: Number(inv.totalMinor),
          amountPaidMinor: Number(inv.amountPaidMinor),
          adjustments,
          currentStatus: inv.status,
        });
        const pdfDownloadUrl = inv.pdfObjectKey
          ? await this.storageService.createSignedDownloadUrl(inv.pdfObjectKey, {
              downloadFileName: `${inv.invoiceNumber}.pdf`,
            })
          : null;

        return {
          id: inv.id,
          tenantId: inv.tenantId,
          tenantName,
          subscriptionId: inv.subscriptionId,
          invoiceNumber: inv.invoiceNumber,
          status: inv.status,
          currency: inv.currency,
          subtotalMinor: Number(inv.subtotalMinor),
          taxMinor: Number(inv.taxMinor),
          discountMinor: Number(inv.discountMinor),
          totalMinor: Number(inv.totalMinor),
          amountPaidMinor: Number(inv.amountPaidMinor),
          creditsAppliedMinor: bal.creditsAppliedMinor,
          debitsAppliedMinor: bal.debitsAppliedMinor,
          adjustedTotalMinor: bal.adjustedTotalMinor,
          balanceDueMinor: bal.balanceDueMinor,
          billingPeriodStart: inv.billingPeriodStart ? inv.billingPeriodStart.toISOString() : null,
          billingPeriodEnd: inv.billingPeriodEnd ? inv.billingPeriodEnd.toISOString() : null,
          issuedAt: inv.issuedAt ? inv.issuedAt.toISOString() : null,
          dueAt: inv.dueAt.toISOString(),
          pdfObjectKey: inv.pdfObjectKey,
          pdfDownloadUrl,
          createdBy: inv.createdBy,
          createdAt: inv.createdAt.toISOString(),
          updatedAt: inv.updatedAt.toISOString(),
          items,
          adjustments,
          payments: invPayments,
        };
      }),
    );
  }

  async listInvoices(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    query: InvoicesQueryDto,
  ): Promise<PaginatedResult<InvoiceDto>> {
    const offset = (query.page - 1) * query.limit;

    if (!principal.isPlatformStaff) {
      const effectiveTenantId = tenantContextId ?? principal.activeTenantId;
      if (!effectiveTenantId) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
      }
      return this.tenantDb.withTenant(effectiveTenantId, async (tx) => {
        const filters: SQL[] = [eq(invoices.tenantId, effectiveTenantId)];
        if (query.status) filters.push(eq(invoices.status, query.status));
        const pattern = buildSearchPattern(query.search);
        if (pattern) {
          filters.push(
            or(ilike(invoices.invoiceNumber, pattern), ilike(tenants.name, pattern))!,
          );
        }
        const whereClause = and(...filters);

        const [countRow] = await tx
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(invoices)
          .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
          .where(whereClause);
        const total = countRow?.total ?? 0;

        const orderExprs = resolveSortOrder(
          {
            invoiceNumber: invoices.invoiceNumber,
            tenantName: tenants.name,
            totalMinor: invoices.totalMinor,
            amountPaidMinor: invoices.amountPaidMinor,
            status: invoices.status,
            dueAt: invoices.dueAt,
            issuedAt: invoices.issuedAt,
            createdAt: invoices.createdAt,
          },
          query.sortBy,
          query.sortOrder,
          desc(invoices.createdAt),
        );

        const rows = await tx
          .select({ inv: invoices, tenantName: tenants.name })
          .from(invoices)
          .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
          .where(whereClause)
          .orderBy(...orderExprs)
          .limit(query.limit)
          .offset(offset);

        const data = await this.hydrateInvoices(tx, rows);
        return new PaginatedResult(data, {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        });
      });
    }

    const isGlobal = principal.globalPermissions.get('billing.invoices.read') === 'GLOBAL';
    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      const targetTenantId = query.tenantId ?? (!isGlobal ? tenantContextId : null);
      if (targetTenantId) {
        filters.push(eq(invoices.tenantId, targetTenantId));
      } else if (!isGlobal) {
        const ids = Array.from(await resolveStaffAccessibleTenantIds(tx, principal.userId));
        if (ids.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(invoices.tenantId, ids));
      }
      if (query.status) filters.push(eq(invoices.status, query.status));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(ilike(invoices.invoiceNumber, pattern), ilike(tenants.name, pattern))!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          invoiceNumber: invoices.invoiceNumber,
          tenantName: tenants.name,
          totalMinor: invoices.totalMinor,
          amountPaidMinor: invoices.amountPaidMinor,
          status: invoices.status,
          dueAt: invoices.dueAt,
          issuedAt: invoices.issuedAt,
          createdAt: invoices.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(invoices.createdAt),
      );

      const rows = await tx
        .select({ inv: invoices, tenantName: tenants.name })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const data = await this.hydrateInvoices(tx, rows);
      return new PaginatedResult(data, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  async getInvoice(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    invoiceId: string,
  ): Promise<InvoiceDto> {
    const run = async (tx: OperixTx) => {
      const [row] = await tx
        .select({ inv: invoices, tenantName: tenants.name })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(eq(invoices.id, invoiceId))
        .limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Invoice not found.');
      }
      const [hydrated] = await this.hydrateInvoices(tx, [row]);
      if (!hydrated) throw new Error('Failed to hydrate invoice');
      return hydrated;
    };

    if (!principal.isPlatformStaff) {
      const effectiveTenantId = tenantContextId ?? principal.activeTenantId;
      if (!effectiveTenantId) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
      }
      return this.tenantDb.withTenant(effectiveTenantId, run);
    }

    return this.tenantDb.withSystemBypass(async (tx) => {
      const dto = await run(tx);
      const isGlobal = principal.globalPermissions.get('billing.invoices.read') === 'GLOBAL';
      if (!isGlobal) {
        const ids = await resolveStaffAccessibleTenantIds(tx, principal.userId);
        if (!ids.has(dto.tenantId)) {
          throw new DomainException('TENANT_SCOPE_VIOLATION', 'Staff lacks access to target tenant.');
        }
      }
      return dto;
    });
  }

  async createInvoice(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateInvoiceDto;
    ipAddress: string | null;
  }): Promise<InvoiceDto> {
    const { principal, dto, ipAddress } = params;
    let totals: ReturnType<typeof computeInvoiceTotals>;
    try {
      totals = computeInvoiceTotals({
        items: dto.items,
        discountMinor: dto.discountMinor,
        taxMinor: dto.taxMinor,
      });
    } catch (err) {
      throw new DomainException(
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Invalid invoice math.',
      );
    }

    const invoiceId = await this.tenantDb.withSystemBypass(async (tx) => {
      const [tenantRow] = await tx
        .select({ id: tenants.id, name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, dto.tenantId))
        .limit(1);
      if (!tenantRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target tenant not found.');
      }

      const invoiceNumber = generateInvoiceNumber();
      const [created] = await tx
        .insert(invoices)
        .values({
          tenantId: dto.tenantId,
          subscriptionId: dto.subscriptionId ?? null,
          invoiceNumber,
          status: 'DRAFT',
          currency: DEFAULT_CURRENCY,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          discountMinor: totals.discountMinor,
          totalMinor: totals.totalMinor,
          amountPaidMinor: 0,
          billingPeriodStart: dto.billingPeriodStart ? new Date(dto.billingPeriodStart) : null,
          billingPeriodEnd: dto.billingPeriodEnd ? new Date(dto.billingPeriodEnd) : null,
          dueAt: new Date(dto.dueAt),
          createdBy: principal.userId,
        })
        .returning();

      if (!created) throw new Error('Failed inserting draft invoice');

      await tx.insert(invoiceItems).values(
        dto.items.map((item, idx) => ({
          tenantId: dto.tenantId,
          invoiceId: created.id,
          description: item.description,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          lineTotalMinor: totals.lineTotalsMinor[idx] ?? item.quantity * item.unitPriceMinor,
        })),
      );

      await this.auditService.record(tx, {
        tenantId: dto.tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.invoice_created',
        entityType: 'invoice',
        entityId: created.id,
        afterData: {
          invoiceNumber,
          totalMinor: totals.totalMinor,
          itemCount: dto.items.length,
        },
        ipAddress,
      });

      return created.id;
    });

    if (dto.issueImmediately) {
      return this.issueInvoice({ principal, invoiceId, ipAddress });
    }

    return this.getInvoice(principal, dto.tenantId, invoiceId);
  }

  async updateDraftInvoice(params: {
    principal: AuthenticatedPrincipal;
    invoiceId: string;
    dto: UpdateInvoiceDraftDto;
    ipAddress: string | null;
  }): Promise<InvoiceDto> {
    const { principal, invoiceId, dto, ipAddress } = params;

    await this.tenantDb.withSystemBypass(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoiceId))
        .limit(1);
      if (!inv) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Invoice not found.');
      }
      if (!canMutateInvoiceLineItems(inv.status)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Issued invoice (${inv.status}) is immutable and cannot be modified; create a Credit or Debit Note instead.`,
        );
      }

      const existingItems = await tx
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, invoiceId));

      const effectiveItems = dto.items ?? existingItems.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPriceMinor: Number(i.unitPriceMinor),
      }));

      let totals: ReturnType<typeof computeInvoiceTotals>;
      try {
        totals = computeInvoiceTotals({
          items: effectiveItems,
          discountMinor: dto.discountMinor ?? Number(inv.discountMinor),
          taxMinor: dto.taxMinor ?? Number(inv.taxMinor),
        });
      } catch (err) {
        throw new DomainException(
          'VALIDATION_ERROR',
          err instanceof Error ? err.message : 'Invalid invoice math.',
        );
      }

      if (dto.items) {
        await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId));
        await tx.insert(invoiceItems).values(
          dto.items.map((item, idx) => ({
            tenantId: inv.tenantId,
            invoiceId,
            description: item.description,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            lineTotalMinor: totals.lineTotalsMinor[idx] ?? item.quantity * item.unitPriceMinor,
          })),
        );
      }

      await tx
        .update(invoices)
        .set({
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          dueAt: dto.dueAt ? new Date(dto.dueAt) : inv.dueAt,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invoiceId));

      await this.auditService.record(tx, {
        tenantId: inv.tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.invoice_draft_updated',
        entityType: 'invoice',
        entityId: invoiceId,
        beforeData: { totalMinor: Number(inv.totalMinor) },
        afterData: { totalMinor: totals.totalMinor },
        ipAddress,
      });
    });

    return this.getInvoice(principal, null, invoiceId);
  }

  async issueInvoice(params: {
    principal: AuthenticatedPrincipal;
    invoiceId: string;
    ipAddress: string | null;
  }): Promise<InvoiceDto> {
    const { principal, invoiceId, ipAddress } = params;

    const prepared = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({ inv: invoices, tenantName: tenants.name })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(eq(invoices.id, invoiceId))
        .limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Invoice not found.');
      }
      if (row.inv.status !== 'DRAFT') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Invoice ${row.inv.invoiceNumber} is already ${row.inv.status} and cannot be re-issued.`,
        );
      }

      const items = await tx
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, invoiceId));
      const now = new Date();
      return { inv: row.inv, tenantName: row.tenantName, items, issuedAt: now };
    });

    const pdfBuffer = await this.pdfGenerator.generate({
      invoiceNumber: prepared.inv.invoiceNumber,
      tenantName: prepared.tenantName,
      status: 'ISSUED',
      currency: prepared.inv.currency,
      issuedAt: prepared.issuedAt,
      dueAt: prepared.inv.dueAt,
      billingPeriodStart: prepared.inv.billingPeriodStart,
      billingPeriodEnd: prepared.inv.billingPeriodEnd,
      subtotalMinor: Number(prepared.inv.subtotalMinor),
      discountMinor: Number(prepared.inv.discountMinor),
      taxMinor: Number(prepared.inv.taxMinor),
      totalMinor: Number(prepared.inv.totalMinor),
      amountPaidMinor: Number(prepared.inv.amountPaidMinor),
      items: prepared.items.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPriceMinor: Number(i.unitPriceMinor),
        lineTotalMinor: Number(i.lineTotalMinor),
      })),
    });

    const storedPdf = await this.storageService.storeGeneratedObject({
      tenantId: prepared.inv.tenantId,
      folder: 'invoices',
      fileName: `${prepared.inv.invoiceNumber}.pdf`,
      mimeType: 'application/pdf',
      buffer: pdfBuffer,
    });

    let outboxEventId: string | null = null;
    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .update(invoices)
        .set({
          status: 'ISSUED',
          issuedAt: prepared.issuedAt,
          pdfObjectKey: storedPdf.objectKey,
          updatedAt: prepared.issuedAt,
        })
        .where(and(eq(invoices.id, invoiceId), eq(invoices.status, 'DRAFT')));

      await this.auditService.record(tx, {
        tenantId: prepared.inv.tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.invoice_issued',
        entityType: 'invoice',
        entityId: invoiceId,
        afterData: {
          invoiceNumber: prepared.inv.invoiceNumber,
          status: 'ISSUED',
          pdfObjectKey: storedPdf.objectKey,
        },
        ipAddress,
      });

      outboxEventId = await this.outboxService.writeInTx(tx, {
        tenantId: prepared.inv.tenantId,
        aggregateType: 'invoice',
        aggregateId: invoiceId,
        eventName: 'billing.invoice_issued',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          invoiceId,
          invoiceNumber: prepared.inv.invoiceNumber,
          tenantId: prepared.inv.tenantId,
          totalMinor: Number(prepared.inv.totalMinor),
          currency: prepared.inv.currency,
        },
      });
    });

    if (outboxEventId) {
      await this.outboxService.notifyRelayBestEffort(outboxEventId);
    }

    return this.getInvoice(principal, prepared.inv.tenantId, invoiceId);
  }

  async createAdjustment(params: {
    principal: AuthenticatedPrincipal;
    invoiceId: string;
    dto: CreateAdjustmentDto;
    ipAddress: string | null;
  }): Promise<AdjustmentDto> {
    const { principal, invoiceId, dto, ipAddress } = params;

    if (!isDistinctMakerChecker(principal.userId, dto.approvedByUserId)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Maker-checker policy requires approvedByUserId to be a different user from the adjustment creator.',
      );
    }

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [approver] = await tx
        .select({
          id: users.id,
          fullName: users.fullName,
          status: users.status,
          isPlatformStaff: users.isPlatformStaff,
        })
        .from(users)
        .where(eq(users.id, dto.approvedByUserId))
        .limit(1);

      if (!approver || !approver.isPlatformStaff || approver.status !== 'ACTIVE') {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Approver must be an active platform staff finance member.',
        );
      }

      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoiceId))
        .limit(1);
      if (!inv) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Invoice not found.');
      }
      if (inv.status === 'DRAFT' || inv.status === 'VOIDED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot apply adjustment to ${inv.status} invoice; issue invoice first or edit draft directly.`,
        );
      }

      const [created] = await tx
        .insert(financialAdjustments)
        .values({
          tenantId: inv.tenantId,
          invoiceId,
          adjustmentType: dto.adjustmentType,
          amountMinor: dto.amountMinor,
          reason: dto.reason,
          createdBy: principal.userId,
          approvedBy: dto.approvedByUserId,
        })
        .returning();

      if (!created) throw new Error('Failed creating financial adjustment');

      const allAdjustments = await tx
        .select()
        .from(financialAdjustments)
        .where(eq(financialAdjustments.invoiceId, invoiceId));

      const bal = computeInvoiceAdjustmentBalance({
        totalMinor: Number(inv.totalMinor),
        amountPaidMinor: Number(inv.amountPaidMinor),
        adjustments: allAdjustments.map((a) => ({
          adjustmentType: a.adjustmentType as AdjustmentDto['adjustmentType'],
          amountMinor: Number(a.amountMinor),
        })),
        currentStatus: inv.status,
      });

      if (bal.recommendedStatus !== inv.status) {
        await tx
          .update(invoices)
          .set({ status: bal.recommendedStatus, updatedAt: new Date() })
          .where(eq(invoices.id, invoiceId));
      }

      await this.auditService.record(tx, {
        tenantId: inv.tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.adjustment_created',
        entityType: 'financial_adjustment',
        entityId: created.id,
        afterData: {
          invoiceId,
          adjustmentType: dto.adjustmentType,
          amountMinor: dto.amountMinor,
          approvedBy: dto.approvedByUserId,
          nextInvoiceStatus: bal.recommendedStatus,
        },
        reason: dto.reason,
        ipAddress,
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        invoiceId: created.invoiceId,
        adjustmentType: created.adjustmentType as AdjustmentDto['adjustmentType'],
        amountMinor: Number(created.amountMinor),
        reason: created.reason,
        createdBy: created.createdBy,
        approvedBy: created.approvedBy,
        approvedByName: approver.fullName,
        createdAt: created.createdAt.toISOString(),
      };
    });
  }

  async listFinanceApprovers(excludeUserId: string): Promise<FinanceApproverDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx
        .select({
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
          roleCode: roles.code,
        })
        .from(users)
        .innerJoin(userRoles, eq(userRoles.userId, users.id))
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(
          and(
            eq(users.isPlatformStaff, true),
            eq(users.status, 'ACTIVE'),
            inArray(roles.code, ['PLATFORM_OWNER', 'PLATFORM_ADMIN', 'FINANCE_MANAGER']),
          ),
        );

      const grouped = new Map<string, FinanceApproverDto>();
      for (const r of rows) {
        if (r.userId === excludeUserId) continue;
        const existing = grouped.get(r.userId);
        if (existing) {
          if (!existing.roleCodes.includes(r.roleCode)) existing.roleCodes.push(r.roleCode);
        } else {
          grouped.set(r.userId, {
            userId: r.userId,
            fullName: r.fullName,
            email: r.email,
            roleCodes: [r.roleCode],
          });
        }
      }
      return Array.from(grouped.values());
    });
  }
}
