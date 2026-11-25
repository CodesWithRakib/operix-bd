# MOD-011 (`M11`) — Client Portal

**Execution Phase:** `PHASE-17` (Full Portal; auth/onboarding/approvals foundation in `PHASE-04`) | **Requirements:** `REQ-061`–`REQ-066` | **Database Tables:** `DB-008`, `DB-009`, `DB-026`, `DB-033`, `DB-116`

---

## 1. Module Purpose
Delivers the dedicated seller-facing `/portal/*` workspace where Bangladeshi online brands monitor orders, courier tracking, returns, analytics, and subscription usage, connect social channels officially, invite their own client staff, and approve sensitive financial/policy requests (`client_approvals`) under strict tenant isolation.

## 2. Business Objectives
- Give paying clients full operational transparency so they trust Operix's managed team without messaging managers for status updates.
- Keep commercial and financial decisions (refunds, high-value cancellations, AI opt-in, channel auth) firmly under seller control.

## 3. Actors & Permissions
- `CLIENT_OWNER`: Full portal permissions within own `tenant_id`, including `PERM-076` (`portal.members.manage`), `PERM-077` (`portal.approvals.decide`), `PERM-029` (channel connect), `PERM-058`–`059` (returns/refunds).
- `CLIENT_MANAGER`: Scoped operational management (`orders`, `products`, `courier`, `returns`, `reports`, `tickets`).
- `CLIENT_STAFF`: Strictly assigned/own operational views (`orders`, `products`).
- `CLIENT_FINANCE_VIEWER`: Read-only access to `subscription`, `invoices`, `payments`, `courier_settlements`, and financial summaries (`PERM-025`, `PERM-081`, `PERM-084`, `PERM-052`, `PERM-079`).

## 4. Functional Requirements
- `REQ-061`: Dedicated `/portal/*` App Router layout locking tenant context strictly to the user's `tenant_members` record (hiding all platform/internal routes).
- `REQ-062`: Operational dashboards and read-only (or policy-permitted) Inbox visibility excluding `internal_notes` and `is_client_visible=false` order/ticket notes.
- `REQ-063`: Self-service catalog, channel OAuth/Embedded Signup (`UI-074`), business hours/holidays, and client team member invitations (`UI-069`).
- `REQ-064`: Client Approvals center (`UI-061`) listing pending refunds, high-value cancellations, policy changes, and AI opt-ins with immutable decision audit.
- `REQ-065`: Subscription usage vs limits, issued invoice PDF downloads, payment history, and gateway self-service payment initiation (`UI-070`).
- `REQ-066`: Role-based PII masking (`CLIENT_FINANCE_VIEWER` & restricted `CLIENT_STAFF` see `017****5678` unless granted `PERM-031`).

## 5. Detailed User Stories
- As a **Client Owner**, I log into `/portal/dashboard`, see 42 confirmed orders, 3 pending courier settlements, and 1 pending refund approval card; I inspect the return photo and click Approve.
- As a **Client Owner**, I invite my warehouse assistant as `CLIENT_STAFF` (orders & products only) so they cannot view Operix subscription invoices or customer bulk exports.

## 6. Complete User Workflows
1. **Client Member Invitation (`API-040`):** `CLIENT_OWNER` opens `/portal/team` -> submits `{ email, roleCode }` -> backend validates `roleCode` belongs strictly to `role_category === 'CLIENT'` (rejects any `PLATFORM_*` role!) -> inserts `user_invitations` (`CLIENT_MEMBER`, `tenantId`) -> sends email -> invitee accepts via `UI-005` (`API-007`) joining `tenant_members` + `user_roles` scoped to `tenantId`.
2. **Client Approval Decision (`API-139`):** Client Owner opens `/portal/approvals` -> views pending `client_approvals` (`payload_snapshot`) -> clicks Approve/Reject with optional/required reason -> backend verifies `status === 'PENDING'`, updates `status`, `decision_by`, `decision_at`, `decision_reason`, writes `audit_logs`, and triggers downstream handler (`RefundsService.markClientApproved()` or `OrdersService.executeApprovedCancel()` or `TenantSettings.enableAi()`).

## 7. Frontend Pages & Components
- `UI-060` `/portal/dashboard`, `UI-061` `/portal/approvals`, `UI-062` `/portal/inbox` & `[id]`, `UI-063` `/portal/orders/*`, `UI-064` `/portal/customers`, `UI-065` `/portal/products`, `UI-066` `/portal/courier`, `UI-067` `/portal/returns/*`, `UI-068` `/portal/reports`, `UI-069` `/portal/team`, `UI-070` `/portal/subscription` & `/portal/invoices`, `UI-071` `/portal/tickets/*`, `UI-072` `/portal/notifications`, `UI-073`–`076` `/portal/settings/*`.

## 8. Backend Modules & Services
- Dedicated portal aggregation endpoints (`modules/clients/portal-approvals.service.ts`, `portal-members.service.ts`) plus tenant-scoped guards & DTO projectors on shared domain services (`inbox`, `orders`, `returns`, `reports`, `finance`, `support`).

## 9. Database Entities & Relationships
- `DB-008` `tenant_members`, `DB-009` `tenant_settings`, `DB-026` `client_profiles`, `DB-033` `client_approvals`, `DB-116`–`119` `support_tickets`.

## 10. API Endpoints
`API-040`, `API-139`, plus tenant-scoped reads/writes across `API-028`–`034`, `037`, `041`–`044`, `050`–`062`, `069`–`085`, `091`–`107`, `122`–`130`, `140`–`141`.

## 11. Request DTOs
- `InvitePortalMemberDto: { email, roleCode: 'CLIENT_OWNER'|'CLIENT_MANAGER'|'CLIENT_STAFF'|'CLIENT_FINANCE_VIEWER' }`
- `DecideApprovalDto: { decision: 'APPROVED'|'REJECTED', reason?: string }`

## 12. Response DTOs
- `ClientApprovalDto`, `TenantMemberDto`, `PortalDashboardDto` (excludes internal workforce utilization & Operix gross margin).

## 13. Validation Rules
- `InvitePortalMemberDto.roleCode` restricted via enum solely to the 4 `CLIENT_*` roles.
- Cannot remove or downgrade the sole remaining active `is_primary_owner = true` `CLIENT_OWNER`.

## 14. Business Rules
- Client users NEVER see `/app/*` or `/platform/*` data, internal Operix employee attendance/payroll, Operix expenses, or `internal_notes`.
- When `tenant_settings.portal_show_conversations === false`, `/portal/inbox` API returns `403 PERMISSION_DENIED` and UI hides Inbox link cleanly.

## 15. State Transitions
- `client_approvals`: `PENDING` -> `APPROVED` | `REJECTED` | `EXPIRED` | `CANCELLED` (one-time decision; re-deciding returns `409 APPROVAL_ALREADY_PROCESSED`).

## 16. Error & Edge Cases
- Client user passes `X-Tenant-Id` of Tenant B in HTTP header -> `TenantMembershipGuard` immediately denies `403 TENANT_SCOPE_VIOLATION` and logs `security_events`.
- Client Owner invites existing Operix user email -> links membership cleanly without overwriting their separate password/other memberships.

## 17. Loading, Empty, Success & Failure UI States
- Mobile-friendly responsive cards (`>= 360px`) for sellers checking dashboard from phones; clean empty approval banner ("All approvals up to date"); distinct forbidden page if role lacks module permission.

## 18. Notifications & Events
- `approvals.updated` (Socket.IO), email/in-app alert when new client approval is waiting.

## 19. Background Jobs
- Expiration check marks stale unapproved `client_approvals` past `expires_at` as `EXPIRED`.

## 20. Security & Tenant-Isolation Requirements
- Cross-tenant negative test suite (`TEST-063`) verifies Client User in Tenant A cannot access any Tenant B resource, cannot read `internal_notes`, and cannot query `/crm/*`, `/workforce/*`, `/finance/expenses`, or `/platform/*`.

## 21. Audit Logging Requirements
- Audited: `portal.member_invited`, `portal.member_removed`, `portal.approval_decided`, `clients.settings_updated`, `clients.agreement_accepted`.

## 22. Unit Tests
- `TEST-061` (Unit): Portal invite validator rejects platform roles (`PLATFORM_ADMIN`, `OPERATIONS_MANAGER`) and protects last primary owner.
- `TEST-062` (Unit): DTO serializer strips `internalNotes` and `isClientVisible=false` notes when actor category is `CLIENT`.

## 23. Integration Tests
- `TEST-063` (Integration): Cross-tenant & cross-surface negative suite: Client A token against Tenant B `GET /orders`, `GET /conversations`, `GET /invoices`, and `GET /admin/health` returns `403`/`404`.
- `TEST-064` (Integration): `POST /portal/approvals/:id/decide` is single-use (`409 APPROVAL_ALREADY_PROCESSED` on second call) and triggers downstream refund/cancel state update.

## 24. E2E Tests
- `TEST-065` (Frontend): Client Portal mobile responsiveness (`375px` viewport) + `CLIENT_FINANCE_VIEWER` restricted navigation check.
- `TEST-066` (E2E): Client Owner logs in -> inspects KPIs -> invites `CLIENT_STAFF` -> approves pending return/refund -> downloads invoice PDF.

## 25. Acceptance Criteria
- Cross-tenant tests pass; client roles restricted from PII/financial actions per config; approvals record actor/time/decision; internal notes never exposed.

## 26. Dependencies on Other Modules
- Surfaces scoped views from `MOD-002`–`008`, `MOD-010`, `MOD-012`–`013`, `MOD-015`, `MOD-018`–`019`.

## 27. External Integration Dependencies
- Payment gateway (`MOD-013`) for invoice pay button; Meta/WhatsApp OAuth (`MOD-003`) for channel connection.

## 28. Definition of Done
- All `UI-060`–`076` routes responsive in `bn`/`en`, negative isolation tests `TEST-061`–`066` green, OpenAPI & docs updated.
