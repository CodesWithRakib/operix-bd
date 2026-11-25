# MOD-010 (`M10`) — QA, SLA & Service Quality

**Execution Phase:** `PHASE-14` | **Requirements:** `REQ-055`–`REQ-060` | **Database Tables:** `DB-094`–`DB-099`, `DB-010`, `DB-011`, `DB-092`

---

## 1. Module Purpose
Ensures consistent operational quality across client accounts via versioned QA checklists, automated sampling queues, immutable read-only inspection of source conversations/orders/calls, coaching/rework workflows, and reproducible business-hours + Bangladesh holiday SLA timers with escalation alerts.

## 2. Business Objectives
- Catch incorrect pricing promises, rude tone, or skipped COD checks before client churn occurs.
- Measure First Response Time (FRT) and Resolution Time fairly against each seller's configured operating calendar.

## 3. Actors & Permissions
- `QA_REVIEWER`: `PERM-073` (`qa.reviews.read`), `PERM-074` (`qa.reviews.create`) — **explicitly denied write permissions on source `orders`, `messages`, and `verification_attempts`**.
- `OPERATIONS_MANAGER`, `PLATFORM_OWNER`/`ADMIN`: `PERM-072` (`qa.templates.manage`), `PERM-073`–`075`.
- `TEAM_LEAD`: `PERM-073`, `PERM-074` (coaching/rework view), `PERM-075` (SLA monitoring & reasoned override).
- `OPERATIONS_EXECUTIVE`: `PERM-073` (`OWN` reviews + `API-120` acknowledge).
- `CLIENT_OWNER`, `CLIENT_MANAGER`: `PERM-073` (Aggregate client QA/SLA report visibility).

## 4. Functional Requirements
- `REQ-055`: Versioned QA templates and checklists (`qa_templates`, `qa_checklists`) locked immutably once published (`is_published = true`).
- `REQ-056`: Scheduled QA sampling rules (e.g., 10% random resolved threads, 100% complaints/RTO escalations) creating review assignments.
- `REQ-057`: Read-only source viewer inside `UI-041` loading exact message/order/call log alongside checklist; reviewer cannot alter source record.
- `REQ-058`: Auto-generate rework/coaching `tasks` (`MOD-009`) when `total_score < pass_threshold` or `severity === 'CRITICAL'`; track employee acknowledgment (`acknowledged_at`).
- `REQ-059`: Deterministic SLA calculator (`SlaClockService`) computing elapsed business minutes strictly from `tenant_business_hours`, `tenant_holidays`, and `sla_events` (`STARTED`, `PAUSED`, `RESUMED`, `MET`, `BREACHED`).
- `REQ-060`: Escalation warnings (`80%` SLA elapsed) and `BREACHED` alerts plus reason-audited SLA pauses/overrides (`API-154`).

## 5. Detailed User Stories
- As a **QA Reviewer**, I open a sampled Messenger thread in `UI-041`, score 5 criteria from Checklist v2 (totalling 68/100, below 80 pass threshold), attach an evidence note citing missed delivery fee disclosure, and submit—automatically creating a coaching task for the agent.
- As an **Operations Manager**, I inspect why a ticket breached SLA and verify from `sla_events` that Friday holiday pause excluded non-working hours reproducibly.

## 6. Complete User Workflows
1. **Checklist Publishing (`API-118`):** Manager creates Template -> adds criteria `[{ key, label, maxScore, criticalFail }]` -> publishes Checklist v1 (`is_published = true`) -> edits create Checklist v2 while historical `qa_reviews` stay bound to v1.
2. **SLA Business-Minute Calculation (`SlaClockService`):** Whenever `conversation` opens or ticket arrives, inserts `sla_events` (`STARTED`). Periodically or on resolution (`MET`), engine sums intersecting intervals between `[started_at, resolved_at]` (minus `PAUSED..RESUMED` intervals) and tenant's `tenant_business_hours` excluding `tenant_holidays` dates in `tenants.timezone` (`Asia/Dhaka`).

## 7. Frontend Pages & Components
- `UI-040` `/app/quality/reviews`, `UI-041` `/app/quality/reviews/[id]`, `UI-042` `/app/quality/sla`, `UI-043` `/app/quality/reports`.

## 8. Backend Modules & Services
- `modules/quality/`: `qa.controller.ts`, `qa.service.ts`, `qa-sampling.processor.ts`, `sla.controller.ts`, `sla-clock.service.ts`, `sla-monitor.processor.ts`.

## 9. Database Entities & Relationships
- `DB-094` `qa_templates`, `DB-095` `qa_checklists`, `DB-096` `qa_reviews`, `DB-097` `qa_review_items`, `DB-098` `sla_policies`, `DB-099` `sla_events`, `DB-010`, `DB-011`, `DB-092`.

## 10. API Endpoints
`API-118`–`API-121`, `API-154`.

## 11. Request DTOs
- `CreateQaTemplateDto`, `PublishChecklistDto`, `SubmitQaReviewDto`, `AcknowledgeQaReviewDto`, `UpsertSlaPolicyDto`, `OverrideSlaDto`.

## 12. Response DTOs
- `QaReviewDetailDto` (`{ review, checklistVersion, sourceSnapshot, items[], reworkTask? }`), `SlaPolicyDto`, `SlaStatusDto`.

## 13. Validation Rules
- Checklist criteria `maxScore` sum must equal `100`.
- `qa_review_items.score` must satisfy `0 <= score <= criterion.maxScore`.
- `OverrideSlaDto.reason` min length 10 chars.

## 14. Business Rules
- QA Reviewer CANNOT review their own work (`reviewer_user_id <> reviewed_user_id`).
- Published `qa_checklists` cannot be edited (`422`); changes generate `version + 1`.
- SLA recalculation from `sla_events` + calendar must always yield identical integer `elapsed_business_minutes`.

## 15. State Transitions
- **SLA:** `STARTED` <-> `PAUSED` -> `WARNING` -> `BREACHED` | `MET`; any active state -> `OVERRIDDEN`.
- **QA Review:** Immutable upon submission; `acknowledged_at` populated when reviewed employee acknowledges.

## 16. Error & Edge Cases
- Agent tries to acknowledge another agent's QA review -> `403 PERMISSION_DENIED`.
- Tenant has no custom `tenant_business_hours` configured -> falls back safely to 24/7 or platform default calendar without throwing divide-by-zero/null errors.

## 17. Loading, Empty, Success & Failure UI States
- Split-pane read-only evidence viewer; clear green/amber/red score badge; SLA countdown timer badge (`12m left` vs `Breached +4m`).

## 18. Notifications & Events
- `sla.warning` (Socket.IO + Team Lead alert), `qa.review_failed_coaching` (assigned agent + Team Lead).

## 19. Background Jobs
- `sla-monitor` (runs every 1–2 min checking active SLA clocks crossing 80%/100%), `qa-sampling` (daily/hourly sampling selector).

## 20. Security & Tenant-Isolation Requirements
- Negative RBAC rule verified: `QA_REVIEWER` attempts `PATCH /orders/:id` or `POST /conversations/:id/messages` -> `403 PERMISSION_DENIED`. RLS on `DB-096`–`099`.

## 21. Audit Logging Requirements
- Audited: `qa.template_published`, `qa.review_submitted`, `qa.review_acknowledged`, `sla.policy_saved`, `sla.overridden`.

## 22. Unit Tests
- `TEST-055` (Unit): `SlaClockService` reproduces exact business minutes across Friday holiday, overnight off-hours, and pause intervals in `Asia/Dhaka`.
- `TEST-056` (Unit): QA checklist validator verifies `sum(maxScore) === 100` and rejects self-review (`reviewer === reviewed`).

## 23. Integration Tests
- `TEST-057` (Integration): `QA_REVIEWER` role returns `403` when attempting to edit source order or send message in inbox.
- `TEST-058` (Integration): Submitting failing QA score (`65 < 80`) creates `tasks` rework item atomically and links `rework_task_id`.

## 24. E2E Tests
- `TEST-059` (Frontend): Split-screen QA review renders immutable snapshot & checklist criteria clearly.
- `TEST-060` (E2E): Conversation hits 80% SLA warning -> resolved -> sampled -> QA review failed -> employee acknowledges coaching task.

## 25. Acceptance Criteria
- Review bound to exact checklist version; reviewer cannot mutate source activity; SLA reproducible from event history + calendar; pauses/overrides audited.

## 26. Dependencies on Other Modules
- `MOD-002` (Business hours/holidays), `MOD-003` (Inbox threads), `MOD-004`/`005` (Orders/COD targets), `MOD-009` (Rework tasks), `MOD-015` (Alerts).

## 27. External Integration Dependencies
- None.

## 28. Definition of Done
- `DB-094`–`099` migrated, `SlaClockService` 100% unit-tested across BD timezone edge cases, `UI-040`–`043` built, `TEST-055`–`060` passing.
