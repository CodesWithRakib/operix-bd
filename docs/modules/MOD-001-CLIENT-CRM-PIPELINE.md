# MOD-001 (`M01`) — Client CRM & Sales Pipeline

**Execution Phase:** `PHASE-04` | **Requirements:** `REQ-001`–`REQ-006` | **Database Tables:** `DB-021`–`DB-025`, `DB-007`, `DB-026`, `DB-027`, `DB-036`

---

## 1. Module Purpose
Manages Operix BD's B2B sales funnel for acquiring Bangladeshi online sellers—capturing prospect leads, preventing duplicate outreach, logging demos and proposals, recording signed commercial contracts, and atomically converting `WON` sellers into isolated client tenants without losing historical sales context.

## 2. Business Objectives
- Standardize seller qualification (daily order volume, niche, existing channels/couriers) before onboarding.
- Prevent two sales agents from pitching the same Facebook/Instagram page simultaneously.
- Preserve complete deal, proposal, and contract history once a prospect converts into a paying tenant.

## 3. Actors & Permissions
- **Sales Agent** (`SALES_AGENT`): `PERM-012` (`crm.leads.read`), `PERM-013` (`crm.leads.create`), `PERM-014` (`crm.leads.update`), `PERM-018` (`crm.proposals.manage`) — restricted to `OWN`/`ASSIGNED` leads.
- **Platform Owner / Platform Admin** (`PLATFORM_OWNER`, `PLATFORM_ADMIN`): Full `GLOBAL` CRM access including `PERM-015` (`crm.leads.assign`), `PERM-016` (`crm.leads.convert`), `PERM-017` (`crm.leads.archive`).
- **Operations Manager** (`OPERATIONS_MANAGER`): Read-only `PERM-012` to forecast upcoming client onboarding load.

## 4. Functional Requirements
- `REQ-001`: Lead CRUD and 8-stage pipeline management (`NEW`..`WON`/`LOST`) with audit logging.
- `REQ-002`: Normalized BD phone (`+8801XXXXXXXXX`) and social page/handle duplicate detection warning without silent merging.
- `REQ-003`: Strict `ASSIGNED`/`OWN` scoping for Sales Agents.
- `REQ-004`: Structured activities (`CALL`, `MEETING`, `DEMO`, `NOTE`, `FOLLOW_UP`), reminders, and lost/competitor tracking.
- `REQ-005`: Versioned proposals (`proposals`) and signed contract registry (`contracts`).
- `REQ-006`: Transactional, idempotent conversion of `WON` leads into `tenants` + `client_profiles` + `subscriptions` + owner invitation.

## 5. Detailed User Stories
- As a **Sales Agent**, I enter a Facebook seller's phone number and page handle so the system warns me if another agent already contacted them before creating a duplicate lead.
- As a **Sales Agent**, I log a discovery demo, send Proposal v1 (`BDT 14,500/mo`), revise to Proposal v2 if negotiated, and upload the signed contract reference.
- As a **Platform Admin**, I click "Convert to Client" on a `WON` lead to provision the seller's tenant, starter onboarding checklist, initial subscription, and owner invitation in one atomic transaction.

## 6. Complete User Workflows
1. **Lead Intake & Duplicate Guard:** Agent opens New Lead drawer (`UI-007`) -> submits `API-015` -> backend normalizes phone via `@operix/contracts/phone` and lowercases social handle -> queries `leads` (`deleted_at IS NULL`) -> if match exists and `confirmDuplicate !== true`, returns `409 DUPLICATE_RESOURCE` with matched lead ID/owner name -> if `confirmDuplicate === true`, saves lead in `NEW` stage + audit log.
2. **Stage Progression & Follow-Up:** Agent drags card in Kanban (`UI-009`) or edits detail (`UI-008`) -> `API-017` validates transition -> `LOST` enforces non-empty `lostReason` -> `API-019` logs calls/demos and optional `nextFollowUpAt` creating a notification/task reminder.
3. **WON Lead-to-Tenant Conversion (`API-020`):** Admin opens `WON` lead -> fills `tenantName`, `slug`, `planId`, `ownerEmail`, `ownerFullName` -> sends `Idempotency-Key` -> backend runs single DB transaction: checks `converted_tenant_id IS NULL` -> inserts `tenants` (`PENDING_SETUP`), `tenant_settings`, `client_profiles`, `client_onboarding_checklists` + items, `subscriptions` (`PENDING_PAYMENT` or `TRIAL`), `user_invitations` (`CLIENT_OWNER`), updates `leads.converted_tenant_id`, inserts `outbox_events` (`invite.email`) & `audit_logs` (`crm.lead.converted`).

## 7. Frontend Pages & Components
- `UI-007` `/app/crm/leads` (`LeadTable`, `LeadFilterBar`, `CreateLeadDrawer`, `DuplicateLeadAlertDialog`)
- `UI-008` `/app/crm/leads/[id]` (`LeadHeaderStepper`, `LeadActivityTimeline`, `ConvertToClientModal`)
- `UI-009` `/app/crm/pipeline` (`CrmKanbanBoard`, `StageColumn`, `LostReasonModal`)
- `UI-010` `/app/crm/proposals` (`ProposalsTable`, `CreateProposalDrawer`)
- `UI-011` `/app/crm/contracts` (`ContractsTable`, `UploadContractModal`)

## 8. Backend Modules & Services
- `apps/api/src/modules/crm/`: `crm.module.ts`, `leads.controller.ts`, `leads.service.ts`, `leads.repository.ts`, `lead-conversion.service.ts`, `proposals.controller.ts`, `proposals.service.ts`.
- Injects `ClientsModule` (`ClientOnboardingService`), `SubscriptionsModule`, `AuthModule` (`InvitationsService`), `AuditService`, `OutboxService`.

## 9. Database Entities & Relationships
- `DB-021` `lead_sources` (1:N `leads`), `DB-022` `leads` (Platform-internal; nullable `converted_tenant_id -> tenants.id`), `DB-023` `lead_activities` (N:1 `leads`), `DB-024` `proposals` (N:1 `leads`, N:1 `plans`), `DB-025` `contracts` (N:1 `leads`, nullable `tenant_id`).

## 10. API Endpoints
`API-014` (`GET /crm/leads`), `API-015` (`POST /crm/leads`), `API-016` (`GET /crm/leads/:leadId`), `API-017` (`PATCH /crm/leads/:leadId`), `API-018` (`POST /crm/leads/:leadId/assign`), `API-019` (`POST /crm/leads/:leadId/activities`), `API-020` (`POST /crm/leads/:leadId/convert`), `API-021` (`DELETE /crm/leads/:leadId`), `API-022` (`GET/POST /crm/proposals`), `API-023` (`POST /crm/contracts`).

## 11. Request DTOs
- `CreateLeadDto`: `{ businessName: string(2..200), ownerName: string(2..180), phone: BdPhone, email?: email, niche: string, socialPageUrl?: url, socialHandle?: string, sourceId?: uuid, estimatedMonthlyOrders?: int>=0, confirmDuplicate?: boolean, notes?: string }`
- `ConvertLeadDto`: `{ tenantName: string(2..180), slug: /^[a-z0-9-]+$/, planId: uuid, ownerEmail: email, ownerFullName: string, timezone?: 'Asia/Dhaka', locale?: 'bn'|'en' }`

## 12. Response DTOs
- `LeadDto`: `{ id, businessName, ownerName, phoneNormalized, niche, socialHandle, stage, assignedSalesUserId, convertedTenantId, createdAt, duplicateWarnings?: DuplicateMatchDto[] }`
- `ConvertLeadResultDto`: `{ tenantId, slug, subscriptionId, invitationId, alreadyConverted: boolean }`

## 13. Validation Rules
- BD phone normalized to `+8801[3-9]\d{8}`; `slug` lowercase alphanumeric + hyphens (`3..64` chars) unique in `tenants`.
- `proposedMonthlyFeeMinor` must be non-negative integer (`BDT poysha`).
- `stage === 'LOST'` requires `lostReason.trim().length >= 3`.

## 14. Business Rules
- CRM leads are `PLATFORM_INTERNAL` (`ADR-014`); client portal users can NEVER query `/crm/*`.
- Converting a lead twice with the same `Idempotency-Key` returns the original `{ tenantId, subscriptionId }` (`alreadyConverted: true`); attempting conversion with a new key on an already-converted lead returns `409 DUPLICATE_RESOURCE`.
- Archiving (`DELETE`) is blocked once `converted_tenant_id IS NOT NULL`.

## 15. State Transitions
- `NEW` -> `CONTACTED` | `QUALIFIED` | `LOST`
- `CONTACTED` -> `QUALIFIED` | `DEMO` | `LOST`
- `QUALIFIED` -> `DEMO` | `PROPOSAL` | `LOST`
- `DEMO` -> `PROPOSAL` | `NEGOTIATION` | `LOST`
- `PROPOSAL` -> `NEGOTIATION` | `WON` | `LOST`
- `NEGOTIATION` -> `WON` | `LOST`
- `LOST` -> `CONTACTED` (reopen by manager/owner with reason)
- `WON` -> terminal for pipeline (allows `convert` only)

## 16. Error & Edge Cases
- Duplicate phone or social handle -> return `409` with existing match metadata unless `confirmDuplicate: true`.
- Slug collision during conversion -> `409 DUPLICATE_RESOURCE` (`fieldErrors.slug`).
- Sales Agent A requests Lead owned by Sales Agent B -> `403 PERMISSION_DENIED`.

## 17. Loading, Empty, Success & Failure UI States
- Loading: Skeleton Kanban columns / table rows. Empty: "No leads match current filter — Create First Lead". Success: Toast + Kanban card move + instant list invalidation. Failure: Field-level Zod error or retry banner with `requestId`.

## 18. Notifications & Events
- Emits `crm.lead.assigned`, `crm.followup.due`, `crm.lead.converted` to `outbox_events` triggering in-app notification for sales owner and invitation email for new `CLIENT_OWNER`.

## 19. Background Jobs
- `notifications` queue sends owner welcome/invite email after conversion commit; scheduled follow-up reminder job checks `lead_activities.next_follow_up_at`.

## 20. Security & Tenant-Isolation Requirements
- `@AllowPlatformOnly()` guard verifies `is_platform_staff === true`; `CLIENT_*` users always receive `403`. Sales Agents filtered by `assigned_sales_user_id = currentUser.id`.

## 21. Audit Logging Requirements
- Audit events: `crm.lead.created`, `crm.lead.updated`, `crm.lead.assigned`, `crm.lead.archived`, `crm.proposal.created`, `crm.contract.recorded`, `crm.lead.converted`.

## 22. Unit Tests
- `TEST-001` (Unit): BD phone normalizer (`017...`, `88017...`, `+88017...`) + duplicate handle matching.
- `TEST-002` (Unit): Lead stage transition validator rejects `NEW -> WON` skip and `LOST` without `lostReason`.

## 23. Integration Tests
- `TEST-003` (Integration): Sales Agent A cannot fetch or update Lead assigned to Sales Agent B (`403`).
- `TEST-004` (Integration): `POST /crm/leads/:id/convert` atomically rolls back `tenant` if `subscription` creation fails, and handles idempotent retry cleanly.

## 24. E2E Tests
- `TEST-005` (Frontend): Kanban stage drag + duplicate warning confirmation dialog in `UI-007`/`UI-009`.
- `TEST-006` (E2E): Complete Lead -> Demo -> Proposal -> WON -> Convert to Tenant -> Client Owner accepts invite (`UI-005`) journey.

## 25. Acceptance Criteria
- Stage transitions audited; duplicate check warns without silent merge; `WON` conversion atomic and idempotent; Sales Agents restricted to own/assigned leads; client users blocked `403`.

## 26. Dependencies on Other Modules
- Consumes `MOD-002` (onboarding checklist, plans, subscriptions), `MOD-015` (invite email), `MOD-018` (auth invites, audit).

## 27. External Integration Dependencies
- Email provider (`MOD-015`) for owner invitation email; R2 storage for signed contract PDFs.

## 28. Definition of Done
- Code, Drizzle migrations for `DB-021`–`DB-025`, guards, UI pages `UI-007`–`UI-011`, unit/integration/E2E tests `TEST-001`–`TEST-006`, and OpenAPI docs complete and passing CI.
