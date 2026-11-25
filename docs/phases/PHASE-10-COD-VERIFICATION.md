# PHASE-10 — COD Verification & Order Operations

### A. Phase Overview
- **Objective:** Implement `MOD-005` (COD Verification & Calling): automatic verification task creation on COD orders, client call scripts, multi-attempt outcome logging, BullMQ delayed callback reminders, Team Lead escalation, explainable advisory risk indicators, and COD Queue UI (`UI-028`).
- **Business Value:** Reduces Bangladesh COD Return-to-Origin (RTO) waste by confirming buyer intent and address before booking courier parcels.
- **Scope:** `DB-070`–`DB-072`; `API-087`–`API-090`; `UI-028`.
- **Dependencies:** `PHASE-09`.
- **Expected Deliverables:** Working COD verification queue, delayed callback scheduler, advisory risk indicator service (non-punitive), and COD-to-Ready-to-Ship transition.
- **Estimated Complexity:** Medium.
- **External Blockers:** None (manual call logging in v1 per `DEC-B07`; voice recording disabled by default).

### B. Exact Implementation Scope
- **Must Be Implemented:** Auto-enqueuing `verification_tasks` on `orders.created` when `paymentMethod === 'COD'` and `tenantSettings.codVerificationRequired === true`, `RiskAdvisorService` (checks prior `customers.rto_count` and recent duplicate orders returning neutral explainable indicators), `VerificationService.logAttempt()` (`CONFIRMED`, `NO_ANSWER`, `BUSY`, `WRONG_NUMBER`, `CANCEL_REQUESTED`, `CALLBACK_REQUESTED`), BullMQ `cod-verification` delayed callback reminder job, escalation when `attempt_count >= cod_max_attempts`, and `UI-028`.
- **Must NOT Be Implemented:** VoIP/cloud telephony dialer or call audio recording (`DEC-B07`), punitive "Fraud/Scammer" labels (`02-MOD-005`).
- **Reuses:** `OrdersService` (status transitions & cancel request), `CustomersService`, `UsageMeteringService` (`COD_CALLS`), `OutboxService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-11` (Courier booking picks up `READY_TO_SHIP`), `PHASE-14` (QA sampling of COD verification tasks), `PHASE-15` (COD confirmation rate reports).

### C. Backend Tasks
1. Implement `VerificationModule`:
   - Event listener on `orders.created` outbox creates `verification_tasks` (`PENDING`) with computed `advisory_risk_flags`.
   - `RiskAdvisorService`: evaluates tenant-scoped rules (`rtoCount > 0`, `recentUnverifiedOrders >= 2`, `shortAddress`) returning `[{ code, label, evidence }]`.
   - `logAttempt(taskId, dto)`: locks task `FOR UPDATE`, logs immutable `verification_attempts`, increments `attempt_count`, records `UsageMeteringService('COD_CALLS')`:
     - `CONFIRMED`: completes task, transitions `orders.status` -> `CONFIRMED` -> `READY_TO_SHIP`, cancels open callbacks.
     - `CALLBACK_REQUESTED`: validates `callbackAt > NOW()`, inserts `callback_schedules`, schedules delayed BullMQ `verification.callback_due` job.
     - `NO_ANSWER`/`BUSY`: escalates to `ESCALATED` if `attemptCount >= tenantSettings.codMaxAttempts`.
     - `WRONG_NUMBER`: moves order to `ON_HOLD`.
     - `CANCEL_REQUESTED`: calls `OrdersService.requestCancel()`.
2. Create empty `TelephonyProvider` interface stub (disabled unless future feature flag enabled) guaranteeing `recording_enabled = false` default.

### D. Frontend Tasks
1. Build `UI-028` (`/app/operations/verification`):
   - Split queue & call panel: due callbacks pinned at top, client-specific Bangla/English call script card, order line items + shipping address + unmasked phone (if `PERM-031`), neutral Advisory Risk Banner, one-click outcome buttons, Callback Datetime Picker modal, attempt timeline.
2. Embed COD attempt history tab inside `UI-027` Order Detail and `UI-063` Client Portal Order Detail.

### E. Database Tasks
1. **Migration `0010_cod_verification.sql`:** Create `DB-070` (`verification_tasks` with `UQ(order_id)`), `DB-071` (`verification_attempts`), `DB-072` (`callback_schedules`) with RLS forced.
2. `REVOKE UPDATE, DELETE ON verification_attempts FROM operix_app;`.

### F. Integration Tasks
- **Ready to Implement:** BullMQ delayed callback notifications; zero external telephony blockers.

### G. Testing Tasks
- **Unit (`TEST-025`, `026`):** `RiskAdvisorService` never labels customers fraudulent; escalation triggers exactly at `cod_max_attempts`.
- **Integration (`TEST-027`, `028`):**
  - `CONFIRMED` atomically updates `verification_tasks`, `orders` (`READY_TO_SHIP`), and `usage_records`.
  - `CALLBACK_REQUESTED` requires future timestamp and schedules BullMQ job cleanly.
  - Order cancelled mid-verification closes `verification_tasks` & cancels callback jobs.
- **Frontend & E2E (`TEST-029`, `030`):** Full COD order -> `NO_ANSWER` -> `CALLBACK_REQUESTED` -> `CONFIRMED` -> Ready-to-Ship queue E2E.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/verification/{verification.module.ts, verification.controller.ts, verification.service.ts, risk-advisor.service.ts, verification.processor.ts}
apps/web/src/features/verification/{api/verification.api.ts, components/{verification-queue.tsx, call-workspace.tsx, risk-banner.tsx, callback-modal.tsx}}
```

### I. Acceptance Criteria
1. Every call attempt logs actor, timestamp, outcome, and notes immutably.
2. Risk flags display factual reasons and avoid defamatory "fraud" labels.
3. Call recording stays disabled by default.

### J. Definition of Done
- [ ] `DB-070`–`072` migrated with RLS.
- [ ] `API-087`–`090` documented in Swagger.
- [ ] Delayed BullMQ callback scheduler tested & passing.
- [ ] `UI-028` complete in all 5 UI states (`bn`/`en`).
- [ ] `TEST-025`–`030` passing.

### K. Handoff to `PHASE-11`
- **Available:** Verified `READY_TO_SHIP` orders ready for single/bulk courier booking.
- **Must Remain Stable:** `orders.status` transitions (`READY_TO_SHIP -> COURIER_BOOKED`).
- **Next Prerequisites:** Courier sandbox/merchant keys (or Manual Courier mode) for `PHASE-11`.
