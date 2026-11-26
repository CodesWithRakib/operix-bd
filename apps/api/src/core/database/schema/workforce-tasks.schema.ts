import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { employees, teams } from './automation-knowledge.schema.js';
import { priorityLevelEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const platformInternalIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)`;

const dualScopeIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

// DB-087: team_members (PLATFORM_INTERNAL)
export const teamMembers = pgTable(
  'team_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_team_members_team_employee').on(table.teamId, table.employeeId),
    pgPolicy('platform_isolation_team_members', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-088: team_client_assignments (PLATFORM_INTERNAL — carries tenant_id reference)
export const teamClientAssignments = pgTable(
  'team_client_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_team_client_assignments_team_tenant').on(table.teamId, table.tenantId),
    index('idx_team_client_assignments_tenant_active').on(table.tenantId, table.isActive),
    pgPolicy('platform_isolation_team_client_assignments', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-089: employee_shifts (PLATFORM_INTERNAL)
export const employeeShifts = pgTable(
  'employee_shifts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    shiftDate: date('shift_date').notNull(),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('SCHEDULED'),
    handoverNotes: text('handover_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_employee_shifts_employee_date').on(table.employeeId, table.shiftDate),
    check(
      'chk_employee_shifts_status',
      sql`${table.status} IN ('SCHEDULED', 'ACTIVE', 'COMPLETED', 'CANCELLED')`,
    ),
    check('chk_employee_shifts_time_order', sql`${table.endTime} > ${table.startTime}`),
    pgPolicy('platform_isolation_employee_shifts', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-090: attendance_records (PLATFORM_INTERNAL)
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    shiftId: uuid('shift_id').references(() => employeeShifts.id, { onDelete: 'set null' }),
    workDate: date('work_date').notNull(),
    clockInAt: timestamp('clock_in_at', { withTimezone: true }).notNull(),
    clockOutAt: timestamp('clock_out_at', { withTimezone: true }),
    status: varchar('status', { length: 24 }).notNull().default('PRESENT'),
    correctedBy: uuid('corrected_by').references(() => users.id, { onDelete: 'set null' }),
    correctionReason: text('correction_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_attendance_records_employee_date').on(table.employeeId, table.workDate),
    check(
      'chk_attendance_records_status',
      sql`${table.status} IN ('PRESENT', 'LATE', 'ABSENT', 'ADJUSTED')`,
    ),
    pgPolicy('platform_isolation_attendance_records', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-091: leave_requests (PLATFORM_INTERNAL)
export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    leaveType: varchar('leave_type', { length: 30 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    reason: text('reason').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('PENDING'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_leave_requests_employee_status').on(table.employeeId, table.status),
    check('chk_leave_requests_date_order', sql`${table.endDate} >= ${table.startDate}`),
    check(
      'chk_leave_requests_status',
      sql`${table.status} IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')`,
    ),
    pgPolicy('platform_isolation_leave_requests', {
      for: 'all',
      to: ['operix_app'],
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-092: tasks (TENANT_SCOPED with nullable tenant_id for internal tasks)
export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    taskType: varchar('task_type', { length: 40 }).notNull(),
    priority: priorityLevelEnum('priority').notNull().default('NORMAL'),
    status: varchar('status', { length: 24 }).notNull().default('OPEN'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    relatedEntityType: varchar('related_entity_type', { length: 60 }),
    relatedEntityId: uuid('related_entity_id'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_tasks_tenant_assigned_status_due').on(
      table.tenantId,
      table.assignedUserId,
      table.status,
      table.dueAt,
    ),
    check(
      'chk_tasks_status',
      sql`${table.status} IN ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED')`,
    ),
    pgPolicy('rls_tasks_dual_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);

// DB-093: task_comments (TENANT_SCOPED with nullable tenant_id matching parent task)
export const taskComments = pgTable(
  'task_comments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_task_comments_task_created').on(table.taskId, table.createdAt),
    pgPolicy('rls_task_comments_dual_isolation', {
      for: 'all',
      to: ['operix_app'],
      using: dualScopeIsolationCheck,
      withCheck: dualScopeIsolationCheck,
    }),
  ],
);
