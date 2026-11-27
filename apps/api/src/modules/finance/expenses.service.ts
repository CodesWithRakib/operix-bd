import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_CURRENCY } from '@operix/config';
import {
  isDistinctMakerChecker,
  type CreateExpenseDto,
  type CreateVendorDto,
  type ExpenseActionDto,
  type ExpenseCategoryDto,
  type ExpenseDto,
  type ExpensesQueryDto,
  type ExpenseStatus,
  type VendorDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  expenseCategories,
  expenses,
  tenants,
  users,
  vendors,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listCategories(): Promise<ExpenseCategoryDto[]> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx
        .select()
        .from(expenseCategories)
        .where(eq(expenseCategories.isActive, true))
        .orderBy(asc(expenseCategories.name));
      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        isActive: r.isActive,
      }));
    });
  }

  async listVendors(): Promise<VendorDto[]> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx.select().from(vendors).orderBy(asc(vendors.name)).limit(200);
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        contactPhone: r.contactPhone,
        email: r.email,
        taxId: r.taxId,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }));
    });
  }

  async createVendor(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateVendorDto;
    ipAddress: string | null;
  }): Promise<VendorDto> {
    const { principal, dto, ipAddress } = params;
    return this.tenantDb.withPlatformScope(async (tx) => {
      const [created] = await tx
        .insert(vendors)
        .values({
          name: dto.name,
          contactPhone: dto.contactPhone ?? null,
          email: dto.email ?? null,
          taxId: dto.taxId ?? null,
        })
        .returning();
      if (!created) throw new Error('Failed inserting vendor');

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.vendor_created',
        entityType: 'vendor',
        entityId: created.id,
        afterData: { name: created.name },
        ipAddress,
      });

      return {
        id: created.id,
        name: created.name,
        contactPhone: created.contactPhone,
        email: created.email,
        taxId: created.taxId,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async listExpenses(query: Partial<ExpensesQueryDto> = {}): Promise<PaginatedResult<ExpenseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const offset = (page - 1) * limit;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.status) filters.push(eq(expenses.status, query.status));
      if (query.categoryId) filters.push(eq(expenses.categoryId, query.categoryId));
      if (query.allocatedTenantId) {
        filters.push(eq(expenses.allocatedTenantId, query.allocatedTenantId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(expenses.description, pattern),
            ilike(expenseCategories.name, pattern),
            ilike(vendors.name, pattern),
            ilike(tenants.name, pattern),
          )!,
        );
      }
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
        .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
        .leftJoin(tenants, eq(tenants.id, expenses.allocatedTenantId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          incurredOn: expenses.incurredOn,
          amountMinor: expenses.amountMinor,
          status: expenses.status,
          categoryName: expenseCategories.name,
          vendorName: vendors.name,
          createdAt: expenses.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(expenses.incurredOn),
        desc(expenses.createdAt),
      );

      const rows = await tx
        .select({
          exp: expenses,
          categoryCode: expenseCategories.code,
          categoryName: expenseCategories.name,
          vendorName: vendors.name,
          allocatedTenantName: tenants.name,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
        .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
        .leftJoin(tenants, eq(tenants.id, expenses.allocatedTenantId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(limit)
        .offset(offset);

      const userIds = Array.from(
        new Set(
          rows.flatMap((r) =>
            [r.exp.createdBy, r.exp.approvedBy].filter((v): v is string => Boolean(v)),
          ),
        ),
      );
      const userRows =
        userIds.length > 0
          ? await tx
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, userIds))
          : [];
      const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

      const data: ExpenseDto[] = rows.map((r) => ({
        id: r.exp.id,
        categoryId: r.exp.categoryId,
        categoryCode: r.categoryCode,
        categoryName: r.categoryName,
        vendorId: r.exp.vendorId,
        vendorName: r.vendorName ?? null,
        allocatedTenantId: r.exp.allocatedTenantId,
        allocatedTenantName: r.allocatedTenantName ?? null,
        description: r.exp.description,
        amountMinor: Number(r.exp.amountMinor),
        currency: r.exp.currency,
        incurredOn: String(r.exp.incurredOn),
        status: r.exp.status as ExpenseStatus,
        receiptObjectKey: r.exp.receiptObjectKey,
        createdBy: r.exp.createdBy,
        createdByName: userMap.get(r.exp.createdBy) ?? null,
        approvedBy: r.exp.approvedBy,
        approvedByName: r.exp.approvedBy ? (userMap.get(r.exp.approvedBy) ?? null) : null,
        approvedAt: r.exp.approvedAt ? r.exp.approvedAt.toISOString() : null,
        createdAt: r.exp.createdAt.toISOString(),
        updatedAt: r.exp.updatedAt.toISOString(),
      }));

      return new PaginatedResult(data, {
        type: 'offset',
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      });
    });
  }

  async createExpense(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateExpenseDto;
    ipAddress: string | null;
  }): Promise<ExpenseDto> {
    const { principal, dto, ipAddress } = params;

    const createdId = await this.tenantDb.withPlatformScope(async (tx) => {
      const [cat] = await tx
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(eq(expenseCategories.id, dto.categoryId))
        .limit(1);
      if (!cat) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Expense category not found.');
      }

      if (dto.vendorId) {
        const [v] = await tx
          .select({ id: vendors.id })
          .from(vendors)
          .where(eq(vendors.id, dto.vendorId))
          .limit(1);
        if (!v) throw new DomainException('RESOURCE_NOT_FOUND', 'Vendor not found.');
      }

      if (dto.allocatedTenantId) {
        const [t] = await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, dto.allocatedTenantId))
          .limit(1);
        if (!t) throw new DomainException('RESOURCE_NOT_FOUND', 'Allocated tenant not found.');
      }

      const [created] = await tx
        .insert(expenses)
        .values({
          categoryId: dto.categoryId,
          vendorId: dto.vendorId ?? null,
          allocatedTenantId: dto.allocatedTenantId ?? null,
          description: dto.description,
          amountMinor: dto.amountMinor,
          currency: DEFAULT_CURRENCY,
          incurredOn: dto.incurredOn,
          status: dto.submitImmediately ? 'SUBMITTED' : 'DRAFT',
          receiptObjectKey: dto.receiptObjectKey ?? null,
          createdBy: principal.userId,
        })
        .returning({ id: expenses.id });

      if (!created) throw new Error('Failed inserting expense record');

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.expense_changed',
        entityType: 'expense',
        entityId: created.id,
        afterData: {
          amountMinor: dto.amountMinor,
          incurredOn: dto.incurredOn,
          status: dto.submitImmediately ? 'SUBMITTED' : 'DRAFT',
          allocatedTenantId: dto.allocatedTenantId ?? null,
        },
        ipAddress,
      });

      return created.id;
    });

    const page = await this.listExpenses({ page: 1, limit: 100 });
    const match = page.data.find((i) => i.id === createdId);
    if (!match) throw new Error('Failed loading created expense');
    return match;
  }

  async actOnExpense(params: {
    principal: AuthenticatedPrincipal;
    expenseId: string;
    dto: ExpenseActionDto;
    ipAddress: string | null;
  }): Promise<ExpenseDto> {
    const { principal, expenseId, dto, ipAddress } = params;

    await this.tenantDb.withPlatformScope(async (tx) => {
      const [exp] = await tx
        .select()
        .from(expenses)
        .where(eq(expenses.id, expenseId))
        .limit(1);
      if (!exp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Expense record not found.');
      }

      const now = new Date();
      if (dto.action === 'APPROVE') {
        if (exp.status !== 'DRAFT' && exp.status !== 'SUBMITTED') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Cannot approve expense from status ${exp.status}.`,
          );
        }
        if (!isDistinctMakerChecker(exp.createdBy, principal.userId)) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Maker-checker policy forbids approving an expense you submitted yourself.',
          );
        }

        await tx
          .update(expenses)
          .set({
            status: 'APPROVED',
            approvedBy: principal.userId,
            approvedAt: now,
            updatedAt: now,
          })
          .where(eq(expenses.id, expenseId));
      } else if (dto.action === 'REJECT') {
        if (exp.status !== 'DRAFT' && exp.status !== 'SUBMITTED') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Cannot reject expense from status ${exp.status}.`,
          );
        }
        if (!isDistinctMakerChecker(exp.createdBy, principal.userId)) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Maker-checker policy forbids rejecting your own submission; withdraw or consult a second approver.',
          );
        }
        await tx
          .update(expenses)
          .set({
            status: 'REJECTED',
            approvedBy: principal.userId,
            approvedAt: now,
            updatedAt: now,
          })
          .where(eq(expenses.id, expenseId));
      } else {
        if (exp.status !== 'APPROVED') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            'Expense must be APPROVED before marking as PAID.',
          );
        }
        await tx
          .update(expenses)
          .set({ status: 'PAID', updatedAt: now })
          .where(eq(expenses.id, expenseId));
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.expense_changed',
        entityType: 'expense',
        entityId: expenseId,
        beforeData: { status: exp.status },
        afterData: {
          status:
            dto.action === 'APPROVE'
              ? 'APPROVED'
              : dto.action === 'REJECT'
                ? 'REJECTED'
                : 'PAID',
          approvedBy: dto.action === 'MARK_PAID' ? exp.approvedBy : principal.userId,
          allocatedTenantId: exp.allocatedTenantId ?? null,
        },
        reason: dto.reason,
        ipAddress,
      });
    });

    const page = await this.listExpenses({ page: 1, limit: 100 });
    const updated = page.data.find((i) => i.id === expenseId);
    if (!updated) throw new Error('Failed loading updated expense');
    return updated;
  }
}
