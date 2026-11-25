# MOD-005 (`M05`) — COD Verification & Calling

**Execution Phase:** `PHASE-10` | **Requirements:** `REQ-025`–`REQ-030` | **Database Tables:** `DB-070`–`DB-072`, `DB-066`, `DB-052`, `DB-092`

---

## 1. Module Purpose
Manages outbound Cash-on-Delivery (COD) confirmation calls to Bangladeshi buyers prior to courier dispatch—reducing expensive Return-to-Origin (RTO) losses through structured queues, client-approved call scripts, multi-attempt callback scheduling, and explainable advisory delivery-risk indicators.

## 2. Business Objectives
- Confirm buyer availability, exact delivery address, and payable COD amount before paying courier charges.
- Prevent unverified or fake/prank orders from shipping while treating buyers fairly (advisory risk reasons, never automated "fraud" blacklisting).

## 3. Actors & Permissions
- `OPERATIONS_EXECUTIVE` (`ASSIGNED`), `TEAM_LEAD` (`TEAM`, escalations & reassign `PERM-050`), `OPERATIONS_MANAGER` (`TENANT`), `PLATFORM_OWNER`/`ADMIN`: `PERM-048` (`verification.tasks.read`), `PERM-049` (`verification.attempts.create`), `PERM-050` (`verification.tasks.assign`).
- `QA_REVIEWER`, `CLIENT_OWNER`, `CLIENT_MANAGER`, `CLIENT_STAFF`: `PERM-048` (Read-only).

## 4. Functional Requirements
- `REQ-025`: Auto-create `verification_tasks` on `PENDING_VERIFICATION` COD orders and route to tenant queue/executives.
- `REQ-026`: Display client-specific Bangla/English call script (`MOD-017` KB link / `client_profiles`), line items, and full shipping address.
- `REQ-027`: Record every call attempt (`verification_attempts`) with actor, UTC timestamp, optional duration, notes, and outcome (`CONFIRMED`, `NO_ANSWER`, `BUSY`, `WRONG_NUMBER`, `CANCEL_REQUESTED`, `CALLBACK_REQUESTED`).
- `REQ-028`: Auto-schedule BullMQ callback reminders (`callback_schedules`) for `CALLBACK_REQUESTED` / retry cooldowns and escalate to Team Lead when `attempt_count >= tenant_settings.cod_max_attempts`.
- `REQ-029`: Compute explainable `advisory_risk_flags` (e.g., `PRIOR_RTO_HISTORY`, `RECENT_DUPLICATE_ORDER`, `INCOMPLETE_ADDRESS`)—strictly non-punitive and never labeled "fraud".
- `REQ-030`: Disable voice recording (`recording_enabled = false`) by default; enforce consent/legal check before any future telephony integration.

## 5. Detailed User Stories
- As an **Operations Executive**, I open the COD queue sorted by due callbacks, call the customer, read the seller's approved Bangla confirmation script, log `NO_ANSWER`, and see the next retry scheduled for 2 hours later.
- As a **Team Lead**, when a customer hits 3 failed call attempts (`ESCALATED`), I review the attempt log and either approve one final attempt, message on WhatsApp/Messenger, or cancel per client policy.

## 6. Complete User Workflows
1. **Queue & Risk Scoring:** Order created in `PENDING_VERIFICATION` -> `VerificationService.createTaskForOrder()` evaluates advisory rules inside tenant scope (`customers.rto_count > 0`, >1 active unverified orders in 24h, missing area/house details) -> stores explainable array `[{ code, label, evidence }]` in `advisory_risk_flags` -> inserts `verification_tasks` (`PENDING`).
2. **Logging Call Attempt (`API-089`):**
   - Executive clicks outcome:
     - `CONFIRMED`: Transitions `verification_tasks.status = 'CONFIRMED'`, sets `completed_at`, transitions `orders.status` -> `CONFIRMED` -> `READY_TO_SHIP` in same transaction, cancels pending callback schedules.
     - `CALLBACK_REQUESTED`: Requires `callbackAt > NOW()`, inserts `callback_schedules` + enqueues delayed BullMQ job (`cod-verification`) for `callbackAt`, sets task `CALLBACK_SCHEDULED`.
     - `NO_ANSWER` / `BUSY`: Increments `attempt_count`. If `attempt_count >= tenant_settings.cod_max_attempts`, transitions task -> `ESCALATED` and notifies Team Lead; otherwise stays `PENDING` with suggested retry time.
     - `WRONG_NUMBER`: Sets order `ON_HOLD` and opens inbox follow-up note/task.
     - `CANCEL_REQUESTED`: Triggers `OrdersService.requestCancel()` following tenant approval threshold rules (`MOD-004`).

## 7. Frontend Pages & Components
- `UI-028` `/app/operations/verification` (`VerificationQueueTable`, `CallWorkspacePanel`, `AdvisoryRiskBanner`, `ClientScriptCard`, `OutcomeButtonsBar`, `CallbackDatetimeModal`, `AttemptHistoryList`)
- Embedded COD Attempt Timeline tab inside `UI-027` Order Detail & `UI-063` Client Portal Order Detail.

## 8. Backend Modules & Services
- `modules/verification/`: `verification.controller.ts`, `verification.service.ts`, `risk-advisor.service.ts`, `verification.processor.ts`.
- `integrations/telephony/` (v1.1 optional interface stub disabled by feature flag).

## 9. Database Entities & Relationships
- `DB-070` `verification_tasks` (`1:1 orders`), `DB-071` `verification_attempts` (`1:N`), `DB-072` `callback_schedules` (`1:N`), `DB-066` `orders`, `DB-052` `customers`.

## 10. API Endpoints
`API-087` (`GET /verification-tasks`), `API-088` (`POST /verification-tasks/:taskId/assign`), `API-089` (`POST /verification-tasks/:taskId/attempts`), `API-090` (`POST /verification-tasks/:taskId/callback`).

## 11. Request DTOs
- `LogVerificationAttemptDto`: `{ outcome: VerificationOutcome, notes?: string(max 1000), durationSeconds?: int>=0, callbackAt?: ISO8601 }`

## 12. Response DTOs
- `VerificationTaskDto`: `{ id, orderId, orderNumber, customerName, phoneMaskedOrFull, codCollectibleMinor, status, attemptCount, maxAttempts, advisoryRiskFlags[], nextCallbackAt, attempts[] }`

## 13. Validation Rules
- `outcome === 'CALLBACK_REQUESTED'` requires `callbackAt` strictly in the future (`<= 7 days`).
- Cannot log attempts once task is `CONFIRMED` or `CANCELLED`.

## 14. Business Rules
- Risk flags NEVER block order processing automatically and NEVER display "Fraud" / "Scammer" text; UI displays neutral factual indicators (`"1 previous RTO parcel in last 90 days"`).
- Confirmation requirement respects `tenant_settings.cod_verification_required`.

## 15. State Transitions
- `PENDING` -> `IN_PROGRESS` -> `CALLBACK_SCHEDULED` | `CONFIRMED` | `ESCALATED` | `CANCELLED`; `CALLBACK_SCHEDULED` -> `IN_PROGRESS` -> `CONFIRMED` | `ESCALATED` | `CANCELLED`; `ESCALATED` -> `CONFIRMED` | `CANCELLED` (by Lead/Manager).

## 16. Error & Edge Cases
- Order cancelled externally while verification task open -> order cancellation handler updates task -> `CANCELLED` and cancels BullMQ callback jobs.
- Simultaneous two agents logging attempt on same task -> optimistic/row lock (`SELECT ... FOR UPDATE`) serializes attempt count cleanly.

## 17. Loading, Empty, Success & Failure UI States
- Queue skeletons; "All COD orders verified!" empty state; overdue callback rows highlighted with subtle amber clock pill; failure toast on stale task state.

## 18. Notifications & Events
- `verification.callback_due` (in-app alert to assigned executive), `verification.escalated` (Team Lead alert), `verification.task.updated` (Socket.IO).

## 19. Background Jobs
- `cod-verification` queue processes delayed callback reminders (`verification.callback_due`) and SLA warnings.

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-070`–`072`; buyer phone visibility governed by `PERM-031` (`customers.pii.unmasked`) — executives assigned to call hold `PERM-031` in tenant scope, while observers without `PERM-031` see masked phones.

## 21. Audit Logging Requirements
- Audited: `verification.assigned`, `verification.attempt_logged`, `verification.callback_scheduled`, `verification.escalated`.

## 22. Unit Tests
- `TEST-025` (Unit): Risk advisor computes `PRIOR_RTO_HISTORY` & `RECENT_DUPLICATE_ORDER` without punitive fraud labels.
- `TEST-026` (Unit): Attempt escalation triggers accurately on `attemptCount === codMaxAttempts`.

## 23. Integration Tests
- `TEST-027` (Integration): Logging `CONFIRMED` transitions `verification_tasks` + `orders` (`READY_TO_SHIP`) atomically and cancels pending callback schedules.
- `TEST-028` (Integration): `CALLBACK_REQUESTED` inserts `callback_schedules` and enqueues delayed BullMQ job.

## 24. E2E Tests
- `TEST-029` (Frontend): Verification queue sorts due callbacks first and blocks `CALLBACK_REQUESTED` without future timestamp.
- `TEST-030` (E2E): COD order -> `NO_ANSWER` -> `CALLBACK_REQUESTED` -> `CONFIRMED` -> appears in Ready-to-Ship courier board.

## 25. Acceptance Criteria
- Actor/timestamp/outcome stored on every attempt; tenant confirmation policy respected; risk flags explainable; recording disabled by default.

## 26. Dependencies on Other Modules
- `MOD-004` (Orders), `MOD-003` (Customers), `MOD-015` (Callback notifications), `MOD-017` (Client scripts), `MOD-010` (COD SLA).

## 27. External Integration Dependencies
- None required for v1 manual call logging; telephony adapter deferred (`DEC-B07`).

## 28. Definition of Done
- `DB-070`–`072` migrated with RLS, BullMQ callback jobs verified, `UI-028` built in `bn`/`en`, `TEST-025`–`030` green.
