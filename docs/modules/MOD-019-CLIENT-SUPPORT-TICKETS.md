# MOD-019 (`M19`) — Client Support & Service Tickets

**Execution Phase:** `PHASE-17` (Full Portal & Support; foundation in `PHASE-04` optional) | **Requirements:** `REQ-109`–`REQ-114` | **Database Tables:** `DB-116`–`DB-119`, `DB-098`, `DB-099`

---

## 1. Module Purpose
Provides a structured B2B helpdesk where client sellers raise operational, billing, integration, or escalation tickets with Operix support teams—enforcing SLA clocks, separating internal staff troubleshooting notes from client-visible replies, and tracking post-resolution CSAT.

## 2. Business Objectives
- Replace unstructured WhatsApp complaints from clients with tracked, SLA-governed tickets linked directly to orders, shipments, or invoices.
- Measure client satisfaction (CSAT) cleanly per account.

## 3. Actors & Permissions
- `SUPPORT_AGENT`, `OPERATIONS_MANAGER`, `PLATFORM_OWNER`, `PLATFORM_ADMIN`: `PERM-103` (`support.tickets.read`), `PERM-104` (`support.tickets.reply`), `PERM-105` (`support.tickets.manage` — assign, escalate, internal notes, resolve).
- `TEAM_LEAD`, `OPERATIONS_EXECUTIVE`, `FINANCE_MANAGER`, `SALES_AGENT`: `PERM-103`, `PERM-104` (`ASSIGNED`/`OWN` scope).
- `CLIENT_OWNER`, `CLIENT_MANAGER`, `CLIENT_STAFF`, `CLIENT_FINANCE_VIEWER`: `PERM-103`, `PERM-104` (own tenant tickets; **strictly blocked from `is_internal_note = true`**).

## 4. Functional Requirements
- `REQ-109`: Tenant-scoped ticket creation (`UI-071` / `UI-058`) with `category`, `priority`, `subject`, attachments, and monotonic `ticket_number` (`TKT-YYYY-0001`).
- `REQ-110`: Ticket assignment, escalation (`ESCALATED`), and optional deep link to `order`, `shipment`, or `invoice`.
- `REQ-111`: Dual-visibility messaging (`support_messages.is_internal_note`) strictly stripping internal notes from client users in DB/service projections.
- `REQ-112`: Business-hours SLA tracking (`MOD-010` `SlaClockService` with `target_type = 'SUPPORT_TICKET'`) pausing automatically while `WAITING_ON_CLIENT`.
- `REQ-113`: Post-resolution 1–5 CSAT rating & optional comment from client portal (`API-141`).
- `REQ-114`: Complete `ticket_events` timeline and `audit_logs` for status/priority/assignment changes.

## 5. Detailed User Stories
- As a **Client Owner**, I open a `HIGH` priority ticket referencing Invoice #OPX-INV-104; Operix Support collaborates internally using private internal notes before sending me one clear public resolution, after which I submit a 5/5 CSAT score.

## 6. Complete User Workflows
1. **Ticket Lifecycle (`API-140`, `API-141`):** Client creates ticket (`OPEN`) -> SLA starts -> Support Agent claims/assigns -> moves `IN_PROGRESS` -> posts internal note (`isInternalNote = true`, requires `PERM-105`) asking Finance Manager to verify IPN -> posts public reply and sets `WAITING_ON_CLIENT` (pauses SLA clock) -> Client replies (resumes SLA clock to `IN_PROGRESS`) -> Support marks `RESOLVED` (`MET` SLA) -> Client rates CSAT (`1..5`) -> transitions `CLOSED`.

## 7. Frontend Pages & Components
- `UI-058` `/app/support/tickets` & `/app/support/tickets/[id]` (`TicketQueueTable`, `TicketThread` with yellow `Internal Note` toggle, `LinkedEntityCard`, `SlaBadge`)
- `UI-071` `/portal/tickets` & `/portal/tickets/[id]` (`CreateTicketDrawer`, `ClientTicketThread`, `CsatRatingWidget`).

## 8. Backend Modules & Services
- `modules/support/`: `tickets.controller.ts`, `tickets.service.ts`, `tickets.repository.ts`. Integrates `SlaClockService` (`MOD-010`).

## 9. Database Entities & Relationships
- `DB-116` `support_tickets`, `DB-117` `support_messages`, `DB-118` `ticket_assignments`, `DB-119` `ticket_events`.

## 10. API Endpoints
`API-140`, `API-141`.

## 11. Request DTOs
- `CreateTicketDto: { category, priority, subject, body, attachmentKeys?, relatedEntityType?, relatedEntityId? }`
- `PostTicketMessageDto: { body, isInternalNote?: boolean, attachmentKeys? }`
- `SubmitCsatDto: { score: int(1..5), comment?: string }`

## 12. Response DTOs
- `TicketDetailDto` (`messages` array omits `isInternalNote === true` rows completely when user is a client role).

## 13. Validation Rules
- `isInternalNote === true` requires `PERM-105` (`403 PERMISSION_DENIED` if client user attempts to send or query internal note flag).
- `csatScore` valid only after `status IN ('RESOLVED', 'CLOSED')` and settable once.

## 14. Business Rules
- Setting `WAITING_ON_CLIENT` automatically logs `sla_events(PAUSED)`; client reply automatically logs `sla_events(RESUMED)` and switches status to `IN_PROGRESS`.

## 15. State Transitions
- `OPEN` -> `IN_PROGRESS` | `ESCALATED` | `RESOLVED`
- `IN_PROGRESS` <-> `WAITING_ON_CLIENT` | `ESCALATED` -> `RESOLVED`
- `RESOLVED` -> `CLOSED` | `IN_PROGRESS` (reopen by client within 7 days)

## 16. Error & Edge Cases
- Client user passes `?includeInternal=true` -> ignored/rejected; DB query unconditionally adds `AND is_internal_note = false` for non-staff roles.
- Client tries to submit CSAT twice -> `409 DUPLICATE_RESOURCE`.

## 17. Loading, Empty, Success & Failure UI States
- Ticket list skeletons; "No open support tickets" empty card; prominent yellow lock header on internal note replies in staff UI.

## 18. Notifications & Events
- `support.ticket_created`, `support.client_replied`, `support.ticket_resolved` (email + in-app).

## 19. Background Jobs
- `sla-monitor` (`MOD-010`) tracks ticket SLA warning/breach; auto-close job moves `RESOLVED` tickets without reply after 7 days to `CLOSED`.

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-116`–`119`; negative integration test verifies client users NEVER receive `is_internal_note = true` messages.

## 21. Audit Logging Requirements
- Audited: `support.ticket_created`, `support.ticket_assigned`, `support.ticket_status_changed`, `support.csat_submitted`.

## 22. Unit Tests
- `TEST-109` (Unit): Ticket state transitions & `WAITING_ON_CLIENT` SLA pause/resume hooks.
- `TEST-110` (Unit): Ticket serializer excludes `isInternalNote = true` messages for all `CLIENT_*` role categories.

## 23. Integration Tests
- `TEST-111` (Integration): Client user calling `GET /tickets/:id` receives only client-visible replies; Tenant B ticket returns `404`/`403`.
- `TEST-112` (Integration): Client user posting `isInternalNote: true` receives `403 PERMISSION_DENIED`.

## 24. E2E Tests
- `TEST-113` (Frontend): Client CSAT rating widget submits score and renders thank-you confirmation.
- `TEST-114` (E2E): Client creates ticket -> Support posts internal note + public reply -> Client replies -> Resolved -> Client submits CSAT.

## 25. Acceptance Criteria
- Internal notes never exposed to client users; ticket state transitions audited; SLA follows configured support hours and holidays.

## 26. Dependencies on Other Modules
- `MOD-010` (SLA calendar), `MOD-011` (Client portal UI), `MOD-015` (Notifications), `MOD-018` (R2 attachments & RLS).

## 27. External Integration Dependencies
- Cloudflare R2 for ticket attachments; Email (`MOD-015`).

## 28. Definition of Done
- `DB-116`–`119` migrated with RLS, note-leakage tests `TEST-109`–`114` green, `UI-058`/`071` complete.
