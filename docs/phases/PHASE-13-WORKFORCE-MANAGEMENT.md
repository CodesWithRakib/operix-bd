# PHASE-13 — Agent Workspace & Workforce Management

### A. Phase Overview
- **Objective:** Implement complete `MOD-009` (Employee & Workforce Management: full employee profiles, team rosters, team-to-client & staff-to-client assignments, shift scheduling, attendance clock-in/out & audited corrections, leave management, cross-module operational tasks, shift handover wizard, and offboarding task reassignment).
- **Business Value:** Gives Operations Managers and Team Leads real-time visibility into staff capacity, prevents orphaned client work across shifts, and locks down terminated accounts instantaneously.
- **Scope:** `DB-085`–`DB-093`; `API-109`–`API-117`; `UI-035`–`UI-039`.
- **Dependencies:** `PHASE-03`, `PHASE-04`, `PHASE-12`.
- **Expected Deliverables:** Complete Workforce & Tasks workspace, audited attendance adjustments, shift handover reassignment flow, and verified termination offboarding drill.
- **Estimated Complexity:** Medium-High.
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** Employee directory & onboarding (`API-109`), team CRUD & `team_members`/`team_client_assignments` (`API-112`), effective-dated `staff_client_assignments` UI & service (`API-111`), weekly `employee_shifts` & end-of-shift handover (`API-113`), `attendance_records` clock-in/out + audited corrections (`API-114`), `leave_requests` approval (`API-115`), operational `tasks` & `task_comments` (`API-116`–`117`), and termination offboarding revoking sessions + surfacing open items (`API-110`).
- **Must NOT Be Implemented:** Payroll disbursement (`PHASE-16` finance), QA scoring (`PHASE-14`).
- **Reuses:** `AuthModule` session revocation, `TenantMembershipGuard`, `AuditService`, `OutboxService`.
- **Later Phases Depending on This Phase:** `PHASE-14` (QA coaching tasks), `PHASE-15` (Workforce utilization BI), `PHASE-16` (Payroll links `employees.id`).

### C. Backend Tasks
1. Complete `WorkforceModule`:
   - `EmployeesService`: invites new staff (`users` + `employees` + role assignment), updates status; on `SUSPENDED` / `TERMINATED`, atomically sets `users.status`, revokes all `user_sessions` & Redis `revoked_sid`, deactivates `staff_client_assignments`, queries open `conversations`, `tasks`, and `verification_tasks` returning `OffboardingImpactDto`.
   - `TeamsService`: manages `teams`, `team_members`, `team_client_assignments` and updates `TenantMembershipGuard` lookup to permit either direct `staff_client_assignments` OR active `team_client_assignments`.
   - `ShiftsService`: weekly schedules, leave conflict warning, `handover(shiftId)` reassigning selected pending tasks/threads and logging handover notes.
   - `AttendanceService`: `clockIn()`, `clockOut()`, `correct()` requiring `correctionReason` (`>= 5` chars) + `audit_logs`.
   - `LeavesService`: blocks self-approval (`employee.user_id !== reviewer.id`).
2. Implement `TasksModule`: tenant-scoped or internal `tasks` CRUD, assignment, completion, and `task_comments`.

### D. Frontend Tasks
1. Build `UI-035` (`/app/workforce/employees`) with Invite Modal, Client Assignments Drawer, and Offboarding Impact Confirmation Modal listing open tasks/chats requiring reassignment.
2. Build `UI-036` (`/app/workforce/teams`), `UI-037` (`/app/workforce/shifts` + Handover Wizard), `UI-038` (`/app/workforce/attendance` + Clock-in Widget + Leave Approval tab), and `UI-039` (`/app/workforce/tasks` Board/Table).

### E. Database Tasks
1. **Migration `0013_workforce_and_tasks.sql`:** Finalize `DB-085`–`DB-093` (`teams`, `employees`, `team_members`, `team_client_assignments`, `employee_shifts`, `attendance_records`, `leave_requests`, `tasks`, `task_comments`) with dual-scope RLS on `tasks` & `task_comments` and `PLATFORM_INTERNAL` protection on `DB-085`–`091`.

### F. Integration Tasks
- **Ready to Implement:** Internal notification triggers on task assignment & leave decision.

### G. Testing Tasks
- **Unit (`TEST-049`, `050`):** Leave date validation & overlap check; `staff_client_assignments` / `team_client_assignments` expiry check.
- **Integration (`TEST-051`, `052`):**
  - Terminating employee via `PATCH /employees/:id` immediately rejects their valid JWT (`401`) and returns open tasks list.
  - Client Portal user calling `GET /employees` or `GET /shifts` receives `403 PERMISSION_DENIED`.
  - Attendance correction without `correctionReason` fails `422`.
- **Frontend & E2E (`TEST-053`, `054`):** Invite staff -> assign to Tenant A -> clock in -> work task -> handover shift -> terminate -> confirm access blocked.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/
  workforce/{workforce.module.ts, employees.controller.ts, employees.service.ts, teams.service.ts, shifts.service.ts, attendance.service.ts, leaves.service.ts}
  tasks/{tasks.module.ts, tasks.controller.ts, tasks.service.ts}
apps/web/src/features/workforce/{api/*, components/*}
```

### I. Acceptance Criteria
1. Termination immediately revokes active sessions and identifies all open items for reassignment.
2. Attendance corrections always audited with reason.
3. Client users never access Operix HR/employee records.

### J. Definition of Done
- [ ] `DB-085`–`093` migrated cleanly.
- [ ] `API-109`–`117` implemented & Swagger documented.
- [ ] `UI-035`–`039` complete in `bn`/`en` with all 5 UI states.
- [ ] `TEST-049`–`054` passing.

### K. Handoff to `PHASE-14`
- **Available:** `employees`, `teams`, `tasks` (used for QA rework), `shift` schedules.
- **Must Remain Stable:** `tasks` creation interface and `employees` active status flags.
- **Next Prerequisites:** Staff activity records (conversations, orders, COD calls) ready for QA sampling & SLA monitoring (`PHASE-14`).
