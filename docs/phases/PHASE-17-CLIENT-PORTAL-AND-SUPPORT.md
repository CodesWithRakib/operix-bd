# PHASE-17 — Client Portal, Self-Service & Support Tickets

### A. Phase Overview
- **Objective:** Deliver the complete seller-facing **Client Portal** (`MOD-011`, `/portal/*`) and **Client Support & Service Tickets** (`MOD-019`), uniting seller KPIs, scoped conversation/order/courier/return views, the Client Approvals Center (`client_approvals`), team management, subscription/invoice self-service, and SLA-tracked B2B support tickets with strict isolation from internal staff notes.
- **Business Value:** Gives Bangladeshi seller owners a sleek, mobile-friendly self-service portal to monitor operations, approve refunds/cancellations, pay bills, and communicate with Operix support transparently.
- **Scope:** `DB-116`–`DB-119`; `API-139`–`API-141` + portal views across `UI-060`–`UI-076` & `UI-058`.
- **Dependencies:** `PHASE-04`, `PHASE-06`, `PHASE-09`, `PHASE-11`, `PHASE-14`, `PHASE-15`, `PHASE-16`.
- **Expected Deliverables:** Complete responsive `(portal)/portal/*` layout & screens, Support Ticket module (`MOD-019`) with CSAT & SLA integration, and passing negative isolation suite proving zero leakage of internal notes or other tenants' data.
- **Estimated Complexity:** High (Cross-module aggregation + strict portal privacy boundaries).
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** `(portal)/portal/layout.tsx` locked to user's own `tenant_id`, all 17 Portal routes (`UI-060`–`UI-076`), `ClientApprovalsService` (`API-139`), `SupportModule` (`support_tickets`, `support_messages` with `is_internal_note` stripped from client DTOs, `ticket_assignments`, `ticket_events`, `SlaClockService` `WAITING_ON_CLIENT` pause/resume, 1–5 CSAT widget), staff Support Ticket workspace (`UI-058`), and role-restricted views for `CLIENT_OWNER`, `CLIENT_MANAGER`, `CLIENT_STAFF`, `CLIENT_FINANCE_VIEWER`.
- **Must NOT Be Implemented:** Exposing `/app/*` routes, internal staff HR/attendance, Operix expenses, or `internal_notes` / `is_internal_note = true` / `is_client_visible = false` records inside `/portal/*`.
- **Reuses:** Domain APIs from `MOD-002`–`008`, `MOD-010`, `MOD-012`–`013`, `MOD-018`.
- **Later Phases Depending on This Phase:** `PHASE-19` (Support ticket notifications), `PHASE-21` (Full cross-surface E2E verification).

### C. Backend Tasks
1. Implement `SupportModule` (`modules/support/`):
   - `TicketsService`: sequential tenant-scoped `ticket_number` (`TKT-YYYY-0001`), links `relatedEntityType`/`relatedEntityId` (verified to belong to tenant), starts `SlaClockService(SUPPORT_TICKET)`.
   - `postMessage()`: allows `isInternalNote = true` ONLY if caller holds `PERM-105` (Support/Ops Manager); rejects client users attempting `isInternalNote = true` with `403`. Always filters `WHERE is_internal_note = false` for `CLIENT_*` roles.
   - `updateStatus()`: `WAITING_ON_CLIENT` pauses SLA clock; client reply resumes SLA clock to `IN_PROGRESS`.
   - `submitCsat()`: once-only 1–5 rating allowed when `status IN ('RESOLVED','CLOSED')`.
2. Finalize `PortalApprovalsService` (`API-139`): processes `APPROVED`/`REJECTED` decisions atomically and dispatches downstream hooks (`RefundsService`, `OrdersService`, `TenantSettings`).
3. Audit all Portal-accessible endpoints (`GET /orders`, `/conversations`, `/customers`, `/reports`) ensuring `CLIENT_*` serializers never return internal staff metadata or unmasked PII without `PERM-031`.

### D. Frontend Tasks
1. Build `(portal)/portal/layout.tsx` mobile-responsive shell (`>= 360px` breakpoint) displaying seller brand, active subscription status banner, Bangla/English toggle, and role-filtered navigation (`07-UI-ROUTES` §3).
2. Complete all Portal screens `UI-060`–`UI-076` (Dashboard, Approvals Hub, Scoped Inbox, Orders + `/portal/orders/new`, Customers, Products, Courier, Returns + `/portal/returns/[id]`, Reports, Team, Subscription/Invoices, Support Tickets + `[id]` + CSAT widget, Notifications, Settings).
3. Build Staff Support workspace `UI-058` (`/app/support/tickets` & `[id]`) featuring yellow-tinted `Internal Note` toggle matching Inbox convention.

### E. Database Tasks
1. **Migration `0017_support_tickets.sql`:** Create `DB-116`–`DB-119` (`support_tickets`, `support_messages`, `ticket_assignments`, `ticket_events`) with RLS forced and `CHK(csat_score BETWEEN 1 AND 5 OR csat_score IS NULL)`.

### F. Integration Tasks
- **Ready to Implement:** R2 ticket attachment uploads (`StorageService` magic-byte check), Email/In-App ticket replies.

### G. Testing Tasks
- **Unit (`TEST-062`, `109`, `110`):** Ticket SLA pause/resume on `WAITING_ON_CLIENT`; DTO serializer guarantees zero `internal_notes` / `isInternalNote=true` rows leak to client roles.
- **Integration (`TEST-063`, `064`, `111`, `112`):**
  - Client A user querying Tenant B `/orders`, `/tickets`, `/invoices` receives `403`/`404`.
  - Client user calling `POST /tickets/:id/messages` with `{ isInternalNote: true }` receives `403`.
  - `CLIENT_FINANCE_VIEWER` blocked from `POST /orders` & `POST /portal/members/invite` (`403`).
  - `POST /portal/approvals/:id/decide` idempotently rejects second submission (`409`).
- **Frontend & E2E (`TEST-065`, `066`, `113`, `114`):** Mobile viewport (`375px`) check + Client Owner dashboard -> approve refund -> pay invoice -> open support ticket -> Support posts internal note + public reply -> Client verifies internal note invisible -> Client submits 5/5 CSAT.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/support/{support.module.ts, tickets.controller.ts, tickets.service.ts, tickets.repository.ts}
apps/web/src/app/(portal)/portal/**
apps/web/src/features/{portal,support}/{api/*, components/*}
```

### I. Acceptance Criteria
1. All cross-tenant and internal-note isolation tests pass 100%.
2. Client Portal works cleanly on desktop and mobile phones (`360px+`).
3. Client approvals record actor, UTC timestamp, decision, and reason accurately.

### J. Definition of Done
- [ ] `DB-116`–`119` migrated with RLS.
- [ ] `API-139`–`141` implemented & Swagger documented.
- [ ] All `UI-058` & `UI-060`–`076` complete in `bn`/`en` across all 5 UI states.
- [ ] `TEST-061`–`066` & `TEST-109`–`114` passing.

### K. Handoff to `PHASE-18`
- **Available:** Full Staff Workspace + Full Client Portal + Support Helpdesk.
- **Must Remain Stable:** Portal surface routing & `client_approvals` contract.
- **Next Prerequisites:** Super-Admin `/platform/*` observability, webhook replay, and DLQ recovery console (`PHASE-18`).
