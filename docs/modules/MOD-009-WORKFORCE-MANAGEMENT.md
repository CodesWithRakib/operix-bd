# MOD-009 (`M09`) — Employee & Workforce Management

**Execution Phase:** `PHASE-03` (Offboarding base) & `PHASE-13` (Full Workforce) | **Requirements:** `REQ-049`–`REQ-054` | **Database Tables:** `DB-085`–`DB-093`, `DB-016`, `DB-002`

---

## 1. Module Purpose
Manages Operix's internal operational workforce: employee profiles, teams, explicit client-tenant assignments (`staff_client_assignments`), shifts, attendance & audited corrections, leave requests, operational task assignment, shift handovers, quality-contextualized performance metrics, and immediate session/task offboarding upon termination.

## 2. Business Objectives
- Enforce least-privilege staff access so Operix employees only view client tenants explicitly assigned to them (`01-PRD` Rule #4).
- Prevent dropped customer inquiries or COD callbacks across shift changes and staff exits.

## 3. Actors & Permissions
- `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `OPERATIONS_MANAGER`: `PERM-065`–`PERM-071`, `PERM-099` (session revoke).
- `TEAM_LEAD`: `PERM-065` (read), `PERM-067` (team shifts/handover), `PERM-068`–`071` (tasks).
- `OPERATIONS_EXECUTIVE`, `QA_REVIEWER`, `SALES_AGENT`, `SUPPORT_AGENT`: `PERM-068`, `PERM-071` (`OWN`/`ASSIGNED` tasks, self clock-in/out, leave requests).

## 4. Functional Requirements
- `REQ-049`: Employee onboarding (`API-109`), teams (`teams`, `team_members`), and explicit `staff_client_assignments` / `team_client_assignments`.
- `REQ-050`: Shift scheduling (`employee_shifts`), attendance clock-in/out (`attendance_records`), and reason-audited attendance adjustments (`API-114`).
- `REQ-051`: Leave requests and Team Lead/Manager approval workflow (`API-115`) surfacing leave conflicts in shift rosters.
- `REQ-052`: Cross-module `tasks` queue, assignment, and end-of-shift handover wizard reassigning unresolved work (`API-113`, `API-116`, `API-117`).
- `REQ-053`: Quality-contextualized employee performance metrics (tasks/orders/chats alongside QA average and rework count — never pure speed KPIs without quality).
- `REQ-054`: Offboarding workflow (`API-110`): setting `SUSPENDED`/`TERMINATED` immediately revokes all `user_sessions` + Redis cache + `refresh_tokens`, disables `staff_client_assignments`, and returns open conversations/tasks for reassignment.

## 5. Detailed User Stories
- As an **Operations Manager**, I assign Executive Rahim exclusively to Tenants A and B via `staff_client_assignments`; when Rahim queries Tenant C, the API denies him `403`.
- As an **Operations Executive**, at shift end (`22:00 BST`), I run the Shift Handover dialog documenting 2 pending COD callbacks and reassigning them to the night-shift lead.
- As a **Platform Admin**, when an employee resigns or is suspended, terminating them immediately kicks out their browser sessions within 1 request and prompts me to reassign their 4 open conversations and 3 tasks.

## 6. Complete User Workflows
1. **Termination & Instant Offboarding (`API-110`):** Manager updates `employmentStatus = 'TERMINATED'` -> backend transaction: updates `employees` & `users.status = 'TERMINATED'`, sets `staff_client_assignments.is_active = false`, sets `user_sessions.revoked_at = NOW()`, revokes `refresh_tokens`, writes `revoked_sid:*` in Redis, queries open `conversations`, `tasks`, and `verification_tasks` assigned to user -> returns `{ employee, openTasksToReassign }` + logs `workforce.employee_terminated` & `security_events`.

## 7. Frontend Pages & Components
- `UI-035` `/app/workforce/employees`, `UI-036` `/app/workforce/teams`, `UI-037` `/app/workforce/shifts`, `UI-038` `/app/workforce/attendance`, `UI-039` `/app/workforce/tasks`.

## 8. Backend Modules & Services
- `modules/workforce/`: `employees.controller.ts`, `employees.service.ts`, `assignments.service.ts`, `shifts.service.ts`, `attendance.service.ts`, `leaves.service.ts`.
- `modules/tasks/`: `tasks.controller.ts`, `tasks.service.ts`.

## 9. Database Entities & Relationships
- `DB-085` `teams`, `DB-086` `employees`, `DB-087` `team_members`, `DB-088` `team_client_assignments`, `DB-016` `staff_client_assignments`, `DB-089` `employee_shifts`, `DB-090` `attendance_records`, `DB-091` `leave_requests`, `DB-092` `tasks`, `DB-093` `task_comments`.

## 10. API Endpoints
`API-109`–`API-117`.

## 11. Request DTOs
- `CreateEmployeeDto`, `UpdateEmployeeDto`, `PutStaffAssignmentsDto`, `CreateShiftDto`, `ShiftHandoverDto`, `CorrectAttendanceDto`, `CreateLeaveDto`, `CreateTaskDto`, `AssignTaskDto`.

## 12. Response DTOs
- `EmployeeDetailDto`, `OffboardingImpactDto` (`{ openConversationsCount, openTasksCount, openVerificationCount }`), `TaskDto`, `TeamDetailDto`.

## 13. Validation Rules
- `LeaveRequest.endDate >= startDate`; overlapping approved leave warns scheduler when assigning shifts.
- Attendance manual correction requires `correctionReason.length >= 5`.

## 14. Business Rules
- `teams`, `employees`, `attendance_records`, `leave_requests`, and `staff_client_assignments` are `PLATFORM_INTERNAL` (`ADR-014`); Client Portal users can NEVER view Operix staff attendance, salaries, or internal employee HR profiles (they manage only their own seller team in `DB-008` `tenant_members`).

## 15. State Transitions
- **Employment:** `ACTIVE` <-> `ON_LEAVE` | `SUSPENDED` -> `TERMINATED` (terminal).
- **Task:** `OPEN` -> `IN_PROGRESS` <-> `BLOCKED` -> `COMPLETED` | `CANCELLED`.
- **Leave:** `PENDING` -> `APPROVED` | `REJECTED` | `CANCELLED`.

## 16. Error & Edge Cases
- Terminated user still holding valid 15-min JWT -> Redis `revoked_sid` check in `JwtAuthGuard` rejects next request immediately with `401 SESSION_EXPIRED`.
- Self-approval of own leave request blocked if `employee.user_id === reviewer.id`.

## 17. Loading, Empty, Success & Failure UI States
- Shift calendar grid skeleton; offboarding confirmation modal prominently lists count of orphaned items requiring immediate reassignment.

## 18. Notifications & Events
- `tasks.assigned` (Socket.IO + in-app), `workforce.leave_decided`, `workforce.shift_handover_completed`.

## 19. Background Jobs
- `notifications` queue sends shift reminders and overdue task alerts.

## 20. Security & Tenant-Isolation Requirements
- `TenantMembershipGuard` checks active `staff_client_assignments` OR `team_client_assignments` (`starts_at <= NOW()` and `(ends_at IS NULL OR ends_at > NOW())`) before granting Operix staff access to any tenant endpoint.

## 21. Audit Logging Requirements
- Audited: `workforce.employee_created`, `workforce.employee_updated`, `workforce.assignments_updated`, `workforce.attendance_corrected`, `workforce.leave_decided`, `workforce.shift_handover`, `tasks.assigned`, `tasks.completed`.

## 22. Unit Tests
- `TEST-049` (Unit): Leave date overlap & attendance correction validation rules.
- `TEST-050` (Unit): Effective-dated `staff_client_assignments` window resolver denies expired assignments.

## 23. Integration Tests
- `TEST-051` (Integration): Terminating employee (`API-110`) immediately invalidates existing JWT/refresh tokens (`401`) and returns open tasks list.
- `TEST-052` (Integration): Staff assigned to Tenant A cannot query Tenant B orders/conversations (`403 TENANT_SCOPE_VIOLATION`).

## 24. E2E Tests
- `TEST-053` (Frontend): Shift handover modal reassigns open tasks cleanly.
- `TEST-054` (E2E): Invite employee -> accept -> assign to Tenant A -> work task -> handover -> terminate -> confirm session blocked.

## 25. Acceptance Criteria
- Termination revokes sessions immediately; open work identified for reassignment; attendance corrections audited; least-privilege client scope enforced.

## 26. Dependencies on Other Modules
- `MOD-018` (Sessions/RBAC/Audit), `MOD-003`/`004`/`005` (Task & handover targets), `MOD-010` (QA/performance context).

## 27. External Integration Dependencies
- Email (`MOD-015`) for employee invitations.

## 28. Definition of Done
- `DB-016`, `DB-085`–`093` migrated, session revocation & assignment enforcement tests `TEST-049`–`054` green, `UI-035`–`039` complete.
