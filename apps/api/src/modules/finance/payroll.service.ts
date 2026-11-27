import { Inject, Injectable } from '@nestjs/common';
import {
  computeSalaryNetPayMinor,
  isDistinctMakerChecker,
  type PayrollActionDto,
  type PayrollQueryDto,
  type SalaryRecordDto,
  type SalaryStatus,
  type UpsertSalaryRecordDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { employees, salaryRecords, users } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class PayrollService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listPayroll(query: Partial<PayrollQueryDto> = {}): Promise<PaginatedResult<SalaryRecordDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const offset = (page - 1) * limit;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.periodMonth) filters.push(eq(salaryRecords.periodMonth, query.periodMonth));
      if (query.status) filters.push(eq(salaryRecords.status, query.status));
      if (query.employeeId) filters.push(eq(salaryRecords.employeeId, query.employeeId));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(users.fullName, pattern),
            ilike(employees.employeeCode, pattern),
            ilike(employees.department, pattern),
            ilike(employees.jobTitle, pattern),
          )!,
        );
      }
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(salaryRecords)
        .innerJoin(employees, eq(employees.id, salaryRecords.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          employeeName: users.fullName,
          employeeCode: employees.employeeCode,
          department: employees.department,
          periodMonth: salaryRecords.periodMonth,
          baseSalaryMinor: salaryRecords.baseSalaryMinor,
          netPayMinor: salaryRecords.netPayMinor,
          status: salaryRecords.status,
          updatedAt: salaryRecords.updatedAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(salaryRecords.periodMonth),
        desc(salaryRecords.updatedAt),
      );

      const rows = await tx
        .select({
          sal: salaryRecords,
          employeeCode: employees.employeeCode,
          designation: employees.jobTitle,
          department: employees.department,
          employeeName: users.fullName,
        })
        .from(salaryRecords)
        .innerJoin(employees, eq(employees.id, salaryRecords.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(limit)
        .offset(offset);

      const data: SalaryRecordDto[] = rows.map((r) => ({
        id: r.sal.id,
        employeeId: r.sal.employeeId,
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        designation: r.designation,
        department: r.department,
        periodMonth: String(r.sal.periodMonth),
        baseSalaryMinor: Number(r.sal.baseSalaryMinor),
        bonusMinor: Number(r.sal.bonusMinor),
        deductionMinor: Number(r.sal.deductionMinor),
        netPayMinor: Number(r.sal.netPayMinor),
        status: r.sal.status as SalaryStatus,
        paidAt: r.sal.paidAt ? r.sal.paidAt.toISOString() : null,
        createdBy: r.sal.createdBy,
        approvedBy: r.sal.approvedBy,
        createdAt: r.sal.createdAt.toISOString(),
        updatedAt: r.sal.updatedAt.toISOString(),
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

  async upsertSalaryRecord(params: {
    principal: AuthenticatedPrincipal;
    dto: UpsertSalaryRecordDto;
    ipAddress: string | null;
  }): Promise<SalaryRecordDto> {
    const { principal, dto, ipAddress } = params;
    let netPayMinor: number;
    try {
      netPayMinor = computeSalaryNetPayMinor({
        baseSalaryMinor: dto.baseSalaryMinor,
        bonusMinor: dto.bonusMinor,
        deductionMinor: dto.deductionMinor,
      });
    } catch (err) {
      throw new DomainException(
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Invalid salary calculation.',
      );
    }

    const recordId = await this.tenantDb.withPlatformScope(async (tx) => {
      const [emp] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.id, dto.employeeId))
        .limit(1);
      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced employee not found.');
      }

      const [existing] = await tx
        .select()
        .from(salaryRecords)
        .where(
          and(
            eq(salaryRecords.employeeId, dto.employeeId),
            eq(salaryRecords.periodMonth, dto.periodMonth),
          ),
        )
        .limit(1);

      const now = new Date();
      if (existing) {
        if (existing.status !== 'DRAFT') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Salary record in ${existing.status} state cannot be edited.`,
          );
        }

        await tx
          .update(salaryRecords)
          .set({
            baseSalaryMinor: dto.baseSalaryMinor,
            bonusMinor: dto.bonusMinor,
            deductionMinor: dto.deductionMinor,
            netPayMinor,
            updatedAt: now,
          })
          .where(eq(salaryRecords.id, existing.id));

        await this.auditService.record(tx, {
          tenantId: null,
          actorUserId: principal.userId,
          actorType: 'USER',
          action: 'finance.payroll_saved',
          entityType: 'salary_record',
          entityId: existing.id,
          beforeData: { netPayMinor: Number(existing.netPayMinor) },
          afterData: { netPayMinor, periodMonth: dto.periodMonth },
          ipAddress,
        });

        return existing.id;
      }

      const [created] = await tx
        .insert(salaryRecords)
        .values({
          employeeId: dto.employeeId,
          periodMonth: dto.periodMonth,
          baseSalaryMinor: dto.baseSalaryMinor,
          bonusMinor: dto.bonusMinor,
          deductionMinor: dto.deductionMinor,
          netPayMinor,
          status: 'DRAFT',
          createdBy: principal.userId,
        })
        .returning({ id: salaryRecords.id });

      if (!created) throw new Error('Failed creating salary record');

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.payroll_saved',
        entityType: 'salary_record',
        entityId: created.id,
        afterData: {
          employeeId: dto.employeeId,
          periodMonth: dto.periodMonth,
          netPayMinor,
        },
        ipAddress,
      });

      return created.id;
    });

    const page = await this.listPayroll({ page: 1, limit: 100 });
    const match = page.data.find((r) => r.id === recordId);
    if (!match) throw new Error('Failed loading salary record');
    return match;
  }

  async actOnSalaryRecord(params: {
    principal: AuthenticatedPrincipal;
    salaryRecordId: string;
    dto: PayrollActionDto;
    ipAddress: string | null;
  }): Promise<SalaryRecordDto> {
    const { principal, salaryRecordId, dto, ipAddress } = params;

    await this.tenantDb.withPlatformScope(async (tx) => {
      const [rec] = await tx
        .select()
        .from(salaryRecords)
        .where(eq(salaryRecords.id, salaryRecordId))
        .limit(1);
      if (!rec) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Salary record not found.');
      }

      const now = new Date();
      if (dto.action === 'APPROVE') {
        if (rec.status !== 'DRAFT') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Cannot approve salary record in status ${rec.status}.`,
          );
        }
        if (!isDistinctMakerChecker(rec.createdBy, principal.userId)) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Maker-checker policy forbids approving a salary record you prepared yourself.',
          );
        }
        await tx
          .update(salaryRecords)
          .set({
            status: 'APPROVED',
            approvedBy: principal.userId,
            updatedAt: now,
          })
          .where(eq(salaryRecords.id, salaryRecordId));
      } else {
        if (rec.status !== 'APPROVED') {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            'Salary record must be APPROVED before marking as PAID.',
          );
        }
        await tx
          .update(salaryRecords)
          .set({
            status: 'PAID',
            paidAt: now,
            updatedAt: now,
          })
          .where(eq(salaryRecords.id, salaryRecordId));
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.payroll_saved',
        entityType: 'salary_record',
        entityId: salaryRecordId,
        beforeData: { status: rec.status },
        afterData: { status: dto.action === 'APPROVE' ? 'APPROVED' : 'PAID' },
        ipAddress,
      });
    });

    const page = await this.listPayroll({ page: 1, limit: 100 });
    const match = page.data.find((r) => r.id === salaryRecordId);
    if (!match) throw new Error('Failed loading updated salary record');
    return match;
  }
}
