import { Inject, Injectable } from '@nestjs/common';
import type {
  AttendanceDto,
  AttendanceQueryDto,
  AttendanceStatus,
  ClockInDto,
  ClockOutDto,
  CorrectAttendanceDto,
} from '@operix/contracts';
import { and, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  attendanceRecords,
  employees,
  employeeShifts,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

function getDhakaTodayIsoDate(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listAttendance(
    principal: AuthenticatedPrincipal,
    query: AttendanceQueryDto,
  ): Promise<PaginatedResult<AttendanceDto>> {
    const offset = (query.page - 1) * query.limit;
    const canManage = principal.effectivePermissions.has('workforce.shifts.manage');

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (!canManage) {
        filters.push(eq(employees.userId, principal.userId));
      } else if (query.employeeId) {
        filters.push(eq(attendanceRecords.employeeId, query.employeeId));
      }
      if (query.dateFrom) filters.push(gte(attendanceRecords.workDate, query.dateFrom));
      if (query.dateTo) filters.push(lte(attendanceRecords.workDate, query.dateTo));
      if (query.status) filters.push(eq(attendanceRecords.status, query.status));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(ilike(users.fullName, pattern), ilike(employees.employeeCode, pattern))!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(attendanceRecords)
        .innerJoin(employees, eq(employees.id, attendanceRecords.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          workDate: attendanceRecords.workDate,
          clockInAt: attendanceRecords.clockInAt,
          status: attendanceRecords.status,
          employeeName: users.fullName,
          employeeCode: employees.employeeCode,
        },
        query.sortBy,
        query.sortOrder,
        desc(attendanceRecords.workDate),
        desc(attendanceRecords.clockInAt),
      );

      const rows = await tx
        .select({
          att: attendanceRecords,
          employeeName: users.fullName,
          employeeCode: employees.employeeCode,
        })
        .from(attendanceRecords)
        .innerJoin(employees, eq(employees.id, attendanceRecords.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items: AttendanceDto[] = rows.map((r) => ({
        id: r.att.id,
        employeeId: r.att.employeeId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        shiftId: r.att.shiftId,
        workDate: r.att.workDate,
        clockInAt: r.att.clockInAt.toISOString(),
        clockOutAt: r.att.clockOutAt ? r.att.clockOutAt.toISOString() : null,
        status: r.att.status as AttendanceStatus,
        correctedBy: r.att.correctedBy,
        correctionReason: r.att.correctionReason,
        createdAt: r.att.createdAt.toISOString(),
        updatedAt: r.att.updatedAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async clockIn(input: {
    principal: AuthenticatedPrincipal;
    dto: ClockInDto;
    ipAddress: string | null;
  }): Promise<AttendanceDto> {
    const now = new Date();
    const workDate = input.dto.workDate ?? getDhakaTodayIsoDate(now);

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [emp] = await tx
        .select({
          id: employees.id,
          employeeCode: employees.employeeCode,
          employmentStatus: employees.employmentStatus,
          fullName: users.fullName,
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(employees.userId, input.principal.userId))
        .limit(1);

      if (!emp || emp.employmentStatus === 'SUSPENDED' || emp.employmentStatus === 'TERMINATED') {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Only active employees may record attendance clock-in.',
        );
      }

      const [existing] = await tx
        .select({ id: attendanceRecords.id })
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.employeeId, emp.id),
            eq(attendanceRecords.workDate, workDate),
          ),
        )
        .limit(1);

      if (existing) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Attendance record for ${workDate} is already logged.`,
        );
      }

      let computedStatus: AttendanceStatus = 'PRESENT';
      if (input.dto.shiftId) {
        const [shift] = await tx
          .select({ startTime: employeeShifts.startTime })
          .from(employeeShifts)
          .where(
            and(
              eq(employeeShifts.id, input.dto.shiftId),
              eq(employeeShifts.employeeId, emp.id),
            ),
          )
          .limit(1);
        if (!shift) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced shift not found.');
        }
        if (now.getTime() > shift.startTime.getTime() + 15 * 60 * 1000) {
          computedStatus = 'LATE';
        }
      }

      const [created] = await tx
        .insert(attendanceRecords)
        .values({
          employeeId: emp.id,
          shiftId: input.dto.shiftId ?? null,
          workDate,
          clockInAt: now,
          status: computedStatus,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to insert attendance clock-in record');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.attendance_logged',
        entityType: 'attendance_record',
        entityId: created.id,
        afterData: { workDate, clockInAt: now.toISOString(), status: computedStatus },
        ipAddress: input.ipAddress,
      });

      return {
        id: created.id,
        employeeId: created.employeeId,
        employeeName: emp.fullName,
        employeeCode: emp.employeeCode,
        shiftId: created.shiftId,
        workDate: created.workDate,
        clockInAt: created.clockInAt.toISOString(),
        clockOutAt: null,
        status: created.status as AttendanceStatus,
        correctedBy: created.correctedBy,
        correctionReason: created.correctionReason,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async clockOut(input: {
    principal: AuthenticatedPrincipal;
    dto: ClockOutDto;
    ipAddress: string | null;
  }): Promise<AttendanceDto> {
    const now = new Date();

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [emp] = await tx
        .select({
          id: employees.id,
          employeeCode: employees.employeeCode,
          fullName: users.fullName,
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(employees.userId, input.principal.userId))
        .limit(1);

      if (!emp) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'No employee profile found for current user.');
      }

      const conds = [eq(attendanceRecords.employeeId, emp.id), isNull(attendanceRecords.clockOutAt)];
      if (input.dto.attendanceId) {
        conds.push(eq(attendanceRecords.id, input.dto.attendanceId));
      }

      const [openRecord] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(...conds))
        .orderBy(desc(attendanceRecords.clockInAt))
        .limit(1);

      if (!openRecord) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'No open clock-in attendance record found to clock out.',
        );
      }

      const [updated] = await tx
        .update(attendanceRecords)
        .set({ clockOutAt: now, updatedAt: now })
        .where(eq(attendanceRecords.id, openRecord.id))
        .returning();

      if (!updated) {
        throw new Error('Failed to update attendance clock-out');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.attendance_logged',
        entityType: 'attendance_record',
        entityId: updated.id,
        afterData: { workDate: updated.workDate, clockOutAt: now.toISOString() },
        ipAddress: input.ipAddress,
      });

      return {
        id: updated.id,
        employeeId: updated.employeeId,
        employeeName: emp.fullName,
        employeeCode: emp.employeeCode,
        shiftId: updated.shiftId,
        workDate: updated.workDate,
        clockInAt: updated.clockInAt.toISOString(),
        clockOutAt: updated.clockOutAt ? updated.clockOutAt.toISOString() : null,
        status: updated.status as AttendanceStatus,
        correctedBy: updated.correctedBy,
        correctionReason: updated.correctionReason,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }

  async correctAttendance(input: {
    principal: AuthenticatedPrincipal;
    attendanceId: string;
    dto: CorrectAttendanceDto;
    ipAddress: string | null;
  }): Promise<AttendanceDto> {
    const reason = input.dto.correctionReason.trim();
    if (reason.length < 5) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Attendance correction requires a reason of at least 5 characters.',
      );
    }

    const now = new Date();
    return this.tenantDb.withPlatformScope(async (tx) => {
      const [row] = await tx
        .select({
          att: attendanceRecords,
          employeeName: users.fullName,
          employeeCode: employees.employeeCode,
        })
        .from(attendanceRecords)
        .innerJoin(employees, eq(employees.id, attendanceRecords.employeeId))
        .innerJoin(users, eq(users.id, employees.userId))
        .where(eq(attendanceRecords.id, input.attendanceId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Attendance record not found.');
      }

      const nextClockIn = input.dto.clockInAt ? new Date(input.dto.clockInAt) : row.att.clockInAt;
      const nextClockOut =
        input.dto.clockOutAt !== undefined
          ? input.dto.clockOutAt
            ? new Date(input.dto.clockOutAt)
            : null
          : row.att.clockOutAt;

      if (nextClockOut && nextClockOut.getTime() <= nextClockIn.getTime()) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Corrected clock-out timestamp must be after clock-in.',
        );
      }

      const nextStatus = input.dto.status ?? 'ADJUSTED';

      const [updated] = await tx
        .update(attendanceRecords)
        .set({
          clockInAt: nextClockIn,
          clockOutAt: nextClockOut,
          status: nextStatus,
          correctedBy: input.principal.userId,
          correctionReason: reason,
          updatedAt: now,
        })
        .where(eq(attendanceRecords.id, row.att.id))
        .returning();

      if (!updated) {
        throw new Error('Failed updating attendance correction');
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'workforce.attendance_corrected',
        entityType: 'attendance_record',
        entityId: row.att.id,
        beforeData: {
          clockInAt: row.att.clockInAt.toISOString(),
          clockOutAt: row.att.clockOutAt ? row.att.clockOutAt.toISOString() : null,
          status: row.att.status,
        },
        afterData: {
          clockInAt: updated.clockInAt.toISOString(),
          clockOutAt: updated.clockOutAt ? updated.clockOutAt.toISOString() : null,
          status: updated.status,
        },
        reason,
        ipAddress: input.ipAddress,
      });

      return {
        id: updated.id,
        employeeId: updated.employeeId,
        employeeName: row.employeeName,
        employeeCode: row.employeeCode,
        shiftId: updated.shiftId,
        workDate: updated.workDate,
        clockInAt: updated.clockInAt.toISOString(),
        clockOutAt: updated.clockOutAt ? updated.clockOutAt.toISOString() : null,
        status: updated.status as AttendanceStatus,
        correctedBy: updated.correctedBy,
        correctionReason: updated.correctionReason,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }
}
