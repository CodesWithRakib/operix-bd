# PHASE-14 — Quality Assurance, SLA & Operational Monitoring

### A. Phase Overview
- **Objective:** Implement `MOD-010` (QA, SLA & Service Quality): versioned QA templates and immutable published checklists, automated sampling rules, read-only evidence inspection for `QA_REVIEWER`, automatic coaching/rework task creation, employee review acknowledgment, and deterministic business-hours + BD holiday SLA clock engine (`sla_policies`, `sla_events`) with escalation alerts.
- **Business Value:** Holds Operix service delivery accountable to measurable quality scores and contractual response/resolution SLAs.
- **Scope:** `DB-094`–`DB-099`; `API-118`–`API-121`, `API-154`; `UI-040`–`UI-043`.
- **Dependencies:** `PHASE-06`, `PHASE-09`, `PHASE-10`, `PHASE-13`.
- **Expected Deliverables:** Reproducible `SlaClockService`, immutable versioned QA checklists, QA sampling & scoring workspace enforcing zero source-record mutation, and SLA escalation monitor.
- **Estimated Complexity:** High (Calendar arithmetic & strict read-only RBAC isolation).
- **External Blockers:** None (`DEC-B02` default Sat–Thu 10:00–22:00 BST + BD holidays configurable per tenant).

### B. Exact Implementation Scope
- **Must Be Implemented:** `qa_templates`, `qa_checklists` (versioned & locked once published), `qa_reviews`, `qa_review_items`, automatic rework task generation via `TasksService`, employee acknowledgment (`API-120`), `SlaClockService` computing exact business minutes from `tenant_business_hours` & `tenant_holidays`, `sla-monitor` BullMQ repeatable job detecting `WARNING` (80%) & `BREACHED` (100%), reasoned SLA pause/override (`API-154`), and `UI-040`–`043`.
- **Must NOT Be Implemented:** Permitting `QA_REVIEWER` to edit original `orders`, `messages`, or `verification_attempts` (strictly forbidden!).
- **Reuses:** `TasksService`, `InboxService`, `OrdersService`, `VerificationService`, `OutboxService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-15` (QA & SLA BI reports), `PHASE-17` (Support Ticket SLA & Client Portal quality summaries).

### C. Backend Tasks
1. Implement `QualityModule`:
   - `QaTemplatesService`: enforces `sum(criteria.maxScore) === 100`, freezes `qa_checklists` upon publish (`is_published = true`), creates `version + 1` on revisions.
   - `QaReviewsService`: verifies `reviewer_user_id !== reviewed_user_id`, validates item scores against exact checklist version, loads read-only snapshot of target (`CONVERSATION`, `ORDER`, `COD_CALL`), if `!passed` or `createReworkTask`, inserts coaching task inside same transaction and links `rework_task_id`.
   - `QaSamplingProcessor`: scheduled job sampling eligible resolved threads/orders/calls per tenant sampling rate.
   - `SlaClockService`: pure deterministic function `calculateBusinessMinutes(startedAt, endAt, pauses[], businessHours[], holidays[], timezone)` computing reproducible integer minutes across DST-free `Asia/Dhaka` nights/weekends/holidays.
   - `SlaMonitorProcessor`: checks open `STARTED` clocks every 1–2 min, emits `sla.warning` at 80% and `sla.breached` at 100%.

### D. Frontend Tasks
1. Build `UI-040` (`/app/quality/reviews`) queue & template manager drawer.
2. Build `UI-041` (`/app/quality/reviews/[id]`) split screen: left read-only immutable transcript/order/call log; right versioned checklist criteria scorer + evidence notes + Rework toggle + Employee Acknowledge button (`UI` enforces read-only source).
3. Build `UI-042` (`/app/quality/sla`) policy configurator + breach/override table (`API-154`) and `UI-043` (`/app/quality/reports`).

### E. Database Tasks
1. **Migration `0014_quality_and_sla.sql`:** Create `DB-094`–`DB-099` with dual-scope RLS on `qa_templates`/`qa_checklists` and strict `TENANT_SCOPED` RLS on `qa_reviews`, `qa_review_items`, `sla_policies`, `sla_events`.
2. `REVOKE UPDATE, DELETE ON sla_events FROM operix_app;`.

### F. Integration Tasks
- None (pure internal business logic + alerts).

### G. Testing Tasks
- **Unit (`TEST-055`, `056`):**
  - `SlaClockService` edge cases: ticket opened Thu 21:45 BST (15 min before close), closed Sun 10:15 BST across Fri off-day + Sat holiday = exact `30` business minutes!
  - QA validator rejects `sum(maxScore) !== 100` and self-review.
- **Integration (`TEST-057`, `058`):**
  - `QA_REVIEWER` token calling `PATCH /orders/:id` or `POST /conversations/:id/messages` receives `403 PERMISSION_DENIED`.
  - Failing QA score atomically creates rework task; SLA override without `reason` rejected `422`.
- **Frontend & E2E (`TEST-059`, `060`):** Sample conversation -> SLA warning -> resolve -> QA fail -> agent acknowledges coaching task.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/quality/{quality.module.ts, qa.controller.ts, qa.service.ts, qa-sampling.processor.ts, sla.controller.ts, sla-clock.service.ts, sla-monitor.processor.ts}
apps/web/src/features/quality/{api/*, components/{qa-split-review.tsx, checklist-builder.tsx, sla-policy-form.tsx}}
```

### I. Acceptance Criteria
1. Every QA review pins exact `checklist_id` version; reviewer cannot edit source records.
2. SLA calculation is 100% deterministic from `sla_events` + tenant business hours/holidays.
3. Pauses, exclusions, and overrides require reasons and write `audit_logs`.

### J. Definition of Done
- [ ] `DB-094`–`099` migrated with RLS.
- [ ] `API-118`–`121`, `154` implemented & Swagger documented.
- [ ] `SlaClockService` boundary test suite passing.
- [ ] `UI-040`–`043` complete in `bn`/`en` with all 5 UI states.
- [ ] `TEST-055`–`060` passing.

### K. Handoff to `PHASE-15`
- **Available:** Live QA scores, SLA compliance events, workforce, order, courier, and inbox metrics.
- **Must Remain Stable:** `sla_events` & `qa_reviews` schema for BI aggregations.
- **Next Prerequisites:** Operational datasets ready for centralized KPI reporting & async exports (`PHASE-15`).
