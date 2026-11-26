import { z } from 'zod';
import {
  AttendanceStatusSchema,
  EmploymentStatusSchema,
  LeaveStatusSchema,
  LeaveTypeSchema,
  PlatformRoleCodeSchema,
  ShiftStatusSchema,
  UserStatusSchema,
} from './enums.js';
import { BdPhoneSchema } from './phone.js';

const OptionalPhoneSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  BdPhoneSchema.nullable().optional(),
);

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Pure validator for effective-dated staff/team client assignments (`TEST-050`).
 * Ensures an assignment is active AND current timestamp falls within `[startsAt, endsAt)`.
 */
export function isAssignmentWindowActive(
  assignment: {
    isActive: boolean;
    startsAt: Date | string;
    endsAt: Date | string | null;
  },
  now: Date = new Date(),
): boolean {
  if (!assignment.isActive) {
    return false;
  }
  const startsAtMs =
    assignment.startsAt instanceof Date
      ? assignment.startsAt.getTime()
      : new Date(assignment.startsAt).getTime();
  if (!Number.isFinite(startsAtMs) || startsAtMs > now.getTime()) {
    return false;
  }
  if (assignment.endsAt === null) {
    return true;
  }
  const endsAtMs =
    assignment.endsAt instanceof Date
      ? assignment.endsAt.getTime()
      : new Date(assignment.endsAt).getTime();
  if (!Number.isFinite(endsAtMs)) {
    return false;
  }
  return endsAtMs > now.getTime();
}

/**
 * Validates `YYYY-MM-DD` leave range (`endDate >= startDate`, `TEST-049`).
 */
export function validateLeaveDateRange(
  startDate: string,
  endDate: string,
): { valid: boolean; reason?: string } {
  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) {
    return { valid: false, reason: 'Dates must be in YYYY-MM-DD format.' };
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { valid: false, reason: 'Invalid calendar date supplied.' };
  }
  if (endMs < startMs) {
    return { valid: false, reason: 'Leave end date must be on or after start date.' };
  }
  return { valid: true };
}

/**
 * Checks inclusive date range overlap `[aStart..aEnd]` vs `[bStart..bEnd]` (`TEST-049`).
 */
export function doLeaveRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Determines whether a shift date overlaps any APPROVED leave request for an employee.
 */
export function hasShiftLeaveConflict(
  shiftDate: string,
  leaves: ReadonlyArray<{ status: string; startDate: string; endDate: string }>,
): boolean {
  return leaves.some(
    (leave) =>
      leave.status === 'APPROVED' &&
      doLeaveRangesOverlap(shiftDate, shiftDate, leave.startDate, leave.endDate),
  );
}

export const EmployeesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(120).optional(),
  employmentStatus: EmploymentStatusSchema.optional(),
  department: z.string().trim().max(80).optional(),
  teamId: z.string().uuid().optional(),
});
export type EmployeesQueryDto = z.infer<typeof EmployeesQuerySchema>;

export const EmployeeTeamMembershipDtoSchema = z.object({
  teamId: z.string().uuid(),
  teamName: z.string(),
});

export const EmployeeDtoSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string(),
  phone: z.string().nullable(),
  userStatus: UserStatusSchema,
  employeeCode: z.string(),
  department: z.string(),
  jobTitle: z.string(),
  managerUserId: z.string().uuid().nullable(),
  employmentStatus: EmploymentStatusSchema,
  joinedOn: z.string(),
  terminatedOn: z.string().nullable(),
  roles: z.array(z.string()),
  teams: z.array(EmployeeTeamMembershipDtoSchema),
  assignedTenantCount: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EmployeeDto = z.infer<typeof EmployeeDtoSchema>;

export const CreateEmployeeSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  fullName: z.string().trim().min(2).max(180),
  phone: OptionalPhoneSchema,
  employeeCode: z.string().trim().min(3).max(40),
  department: z.string().trim().min(2).max(80),
  jobTitle: z.string().trim().min(2).max(100),
  managerUserId: z.string().uuid().nullable().optional(),
  roleCode: PlatformRoleCodeSchema.default('OPERATIONS_EXECUTIVE'),
  joinedOn: z.string().regex(ISO_DATE_REGEX),
});
export type CreateEmployeeDto = z.infer<typeof CreateEmployeeSchema>;

export const CreateEmployeeResponseSchema = z.object({
  employee: EmployeeDtoSchema,
  invitationId: z.string().uuid(),
  invitationToken: z.string().nullable(),
});
export type CreateEmployeeResponseDto = z.infer<typeof CreateEmployeeResponseSchema>;

export const UpdateEmployeeSchema = z
  .object({
    department: z.string().trim().min(2).max(80).optional(),
    jobTitle: z.string().trim().min(2).max(100).optional(),
    managerUserId: z.string().uuid().nullable().optional(),
    employmentStatus: EmploymentStatusSchema.optional(),
    terminatedOn: z.string().regex(ISO_DATE_REGEX).nullable().optional(),
  })
  .refine(
    (v) =>
      v.department !== undefined ||
      v.jobTitle !== undefined ||
      v.managerUserId !== undefined ||
      v.employmentStatus !== undefined ||
      v.terminatedOn !== undefined,
    { message: 'At least one field must be provided.' },
  );
export type UpdateEmployeeDto = z.infer<typeof UpdateEmployeeSchema>;

export const OffboardingItemDtoSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid().nullable(),
  label: z.string(),
  status: z.string(),
});
export type OffboardingItemDto = z.infer<typeof OffboardingItemDtoSchema>;

export const OffboardingImpactDtoSchema = z.object({
  sessionsRevokedCount: z.number().int().min(0),
  openConversationsCount: z.number().int().min(0),
  openTasksCount: z.number().int().min(0),
  openVerificationCount: z.number().int().min(0),
  openConversations: z.array(OffboardingItemDtoSchema),
  openTasks: z.array(OffboardingItemDtoSchema),
  openVerifications: z.array(OffboardingItemDtoSchema),
});
export type OffboardingImpactDto = z.infer<typeof OffboardingImpactDtoSchema>;

export const UpdateEmployeeResultDtoSchema = z.object({
  employee: EmployeeDtoSchema,
  openTasksToReassign: OffboardingImpactDtoSchema,
});
export type UpdateEmployeeResultDto = z.infer<typeof UpdateEmployeeResultDtoSchema>;

export const EmployeeClientAssignmentInputSchema = z
  .object({
    tenantId: z.string().uuid(),
    assignmentRole: PlatformRoleCodeSchema.default('OPERATIONS_EXECUTIVE'),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  })
  .refine(
    (v) => {
      if (!v.startsAt || !v.endsAt) return true;
      return new Date(v.endsAt).getTime() > new Date(v.startsAt).getTime();
    },
    { message: 'Assignment end timestamp must be after start timestamp.' },
  );

export const PutEmployeeClientAssignmentsSchema = z.object({
  assignments: z.array(EmployeeClientAssignmentInputSchema).max(100),
});
export type PutEmployeeClientAssignmentsDto = z.infer<typeof PutEmployeeClientAssignmentsSchema>;

export const EmployeeClientAssignmentDtoSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantName: z.string(),
  tenantSlug: z.string(),
  assignmentRole: z.string(),
  isActive: z.boolean(),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
});
export type EmployeeClientAssignmentDto = z.infer<typeof EmployeeClientAssignmentDtoSchema>;

export const TeamsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  activeOnly: z.coerce.boolean().optional(),
});
export type TeamsQueryDto = z.infer<typeof TeamsQuerySchema>;

export const CreateTeamSchema = z.object({
  name: z.string().trim().min(2).max(120),
  leadUserId: z.string().uuid().nullable().optional(),
  isActive: z.boolean().default(true),
});
export type CreateTeamDto = z.infer<typeof CreateTeamSchema>;

export const PutTeamMembersSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  leadUserId: z.string().uuid().nullable().optional(),
  isActive: z.boolean().optional(),
  employeeIds: z.array(z.string().uuid()).max(200),
  tenantIds: z.array(z.string().uuid()).max(100),
});
export type PutTeamMembersDto = z.infer<typeof PutTeamMembersSchema>;

export const TeamMemberItemSchema = z.object({
  employeeId: z.string().uuid(),
  userId: z.string().uuid(),
  employeeCode: z.string(),
  fullName: z.string(),
  jobTitle: z.string(),
  employmentStatus: EmploymentStatusSchema,
});

export const TeamTenantItemSchema = z.object({
  tenantId: z.string().uuid(),
  tenantName: z.string(),
  tenantSlug: z.string(),
  isActive: z.boolean(),
});

export const TeamDetailDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  leadUserId: z.string().uuid().nullable(),
  leadName: z.string().nullable(),
  isActive: z.boolean(),
  members: z.array(TeamMemberItemSchema),
  assignedTenants: z.array(TeamTenantItemSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TeamDetailDto = z.infer<typeof TeamDetailDtoSchema>;

export const ShiftsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  employeeId: z.string().uuid().optional(),
  dateFrom: z.string().regex(ISO_DATE_REGEX).optional(),
  dateTo: z.string().regex(ISO_DATE_REGEX).optional(),
  status: ShiftStatusSchema.optional(),
});
export type ShiftsQueryDto = z.infer<typeof ShiftsQuerySchema>;

export const CreateShiftSchema = z
  .object({
    employeeId: z.string().uuid(),
    shiftDate: z.string().regex(ISO_DATE_REGEX),
    startTime: z.string().datetime(),
    endTime: z.string().datetime(),
  })
  .refine((v) => new Date(v.endTime).getTime() > new Date(v.startTime).getTime(), {
    message: 'Shift end time must be after start time.',
  });
export type CreateShiftDto = z.infer<typeof CreateShiftSchema>;

export const ShiftHandoverSchema = z.object({
  handoverNotes: z.string().trim().min(5).max(2000),
  reassignToUserId: z.string().uuid().nullable().optional(),
  taskIds: z.array(z.string().uuid()).max(100).default([]),
  conversationIds: z.array(z.string().uuid()).max(100).default([]),
});
export type ShiftHandoverDto = z.infer<typeof ShiftHandoverSchema>;

export const ShiftDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  userId: z.string().uuid(),
  employeeName: z.string(),
  employeeCode: z.string(),
  shiftDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  status: ShiftStatusSchema,
  handoverNotes: z.string().nullable(),
  leaveConflictWarning: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ShiftDto = z.infer<typeof ShiftDtoSchema>;

export const ShiftHandoverResultDtoSchema = z.object({
  shift: ShiftDtoSchema,
  reassignedTasksCount: z.number().int().min(0),
  reassignedConversationsCount: z.number().int().min(0),
});
export type ShiftHandoverResultDto = z.infer<typeof ShiftHandoverResultDtoSchema>;

export const AttendanceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  employeeId: z.string().uuid().optional(),
  dateFrom: z.string().regex(ISO_DATE_REGEX).optional(),
  dateTo: z.string().regex(ISO_DATE_REGEX).optional(),
  status: AttendanceStatusSchema.optional(),
});
export type AttendanceQueryDto = z.infer<typeof AttendanceQuerySchema>;

export const ClockInSchema = z.object({
  shiftId: z.string().uuid().nullable().optional(),
  workDate: z.string().regex(ISO_DATE_REGEX).optional(),
});
export type ClockInDto = z.infer<typeof ClockInSchema>;

export const ClockOutSchema = z.object({
  attendanceId: z.string().uuid().optional(),
});
export type ClockOutDto = z.infer<typeof ClockOutSchema>;

export const CorrectAttendanceSchema = z.object({
  correctionReason: z.string().trim().min(5, 'Correction reason must be at least 5 characters.').max(500),
  clockInAt: z.string().datetime().optional(),
  clockOutAt: z.string().datetime().nullable().optional(),
  status: AttendanceStatusSchema.optional(),
});
export type CorrectAttendanceDto = z.infer<typeof CorrectAttendanceSchema>;

export const AttendanceDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeName: z.string(),
  employeeCode: z.string(),
  shiftId: z.string().uuid().nullable(),
  workDate: z.string(),
  clockInAt: z.string(),
  clockOutAt: z.string().nullable(),
  status: AttendanceStatusSchema,
  correctedBy: z.string().uuid().nullable(),
  correctionReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AttendanceDto = z.infer<typeof AttendanceDtoSchema>;

export const LeavesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  employeeId: z.string().uuid().optional(),
  status: LeaveStatusSchema.optional(),
});
export type LeavesQueryDto = z.infer<typeof LeavesQuerySchema>;

export const CreateLeaveSchema = z
  .object({
    leaveType: LeaveTypeSchema,
    startDate: z.string().regex(ISO_DATE_REGEX),
    endDate: z.string().regex(ISO_DATE_REGEX),
    reason: z.string().trim().min(5).max(1000),
  })
  .superRefine((v, ctx) => {
    const check = validateLeaveDateRange(v.startDate, v.endDate);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: check.reason ?? 'Invalid leave dates.',
      });
    }
  });
export type CreateLeaveDto = z.infer<typeof CreateLeaveSchema>;

export const DecideLeaveSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
});
export type DecideLeaveDto = z.infer<typeof DecideLeaveSchema>;

export const LeaveRequestDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeUserId: z.string().uuid(),
  employeeName: z.string(),
  employeeCode: z.string(),
  leaveType: LeaveTypeSchema,
  startDate: z.string(),
  endDate: z.string(),
  reason: z.string(),
  status: LeaveStatusSchema,
  reviewedBy: z.string().uuid().nullable(),
  reviewedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LeaveRequestDto = z.infer<typeof LeaveRequestDtoSchema>;

export const TenantDirectoryOptionSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
});
export type TenantDirectoryOptionDto = z.infer<typeof TenantDirectoryOptionSchema>;
