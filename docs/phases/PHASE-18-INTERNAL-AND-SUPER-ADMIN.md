# PHASE-18 — Internal Admin & Super Admin Console (`/platform`)

### A. Phase Overview
- **Objective:** Implement complete `MOD-020` (Platform Administration & System Operations): dedicated `/platform/*` super-admin console covering global platform overview, composite health separation (`app` vs `external providers`), tenant & user administration, subscription plans management, feature flags, integration health monitor, sanitized `webhook_events` inspector & idempotent replay, BullMQ `job_failures` dead-letter console & safe retry, maintenance mode toggle, and backup/restore drill logs.
- **Business Value:** Empowers Platform Owners and Admins to diagnose, recover, and govern multi-tenant production operations safely without raw DB access.
- **Scope:** `DB-121`–`DB-124`; `API-144`–`API-150`; `UI-077`–`UI-086`.
- **Dependencies:** `PHASE-03`, `PHASE-04`, `PHASE-07`, `PHASE-16`, `PHASE-17`.
- **Expected Deliverables:** Complete `/platform/*` UI, dead-letter listener writing `job_failures` from all BullMQ workers, safe idempotent webhook replay & job retry APIs, feature-flag evaluator, and composite health dashboard.
- **Estimated Complexity:** Medium-High.
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** Global BullMQ `failed` event listener capturing terminal exhausted jobs into `job_failures` (`DB-123`), `PlatformHealthService` distinguishing PostgreSQL/Redis/R2/Workers from Meta/Courier/SSLCommerz health, `WebhookInspectorService` (blocking replay of invalid-signature events), `JobRecoveryService` (enforcing >=10-char `reason` and calling reconciliation check before retrying courier/payment jobs), `FeatureFlagsService` (global + per-tenant overrides), maintenance mode middleware (`503` banner/read-only except `/platform/*` & `/health/*`), `BackupsService` (`backup_records`), and `UI-077`–`086`.
- **Must NOT Be Implemented:** Direct raw SQL query consoles in UI (security hazard), silent retries without audit reasons.
- **Reuses:** `AuditService`, `WebhooksModule`, `OutboxService`, `CourierReconciliationService`, `PaymentsService`.
- **Later Phases Depending on This Phase:** `PHASE-19` (Feature-flagging SMS channel), `PHASE-22` (Launch health & backup verification), `PHASE-23` (Post-launch operations monitoring).

### C. Backend Tasks
1. Implement global BullMQ DLQ hook in `apps/worker`: whenever any queue job reaches `attemptsMade === maxAttempts`, persist sanitized payload (`redactSecrets()`) + error stack summary into `job_failures` (`DEAD_LETTERED`).
2. Implement `PlatformModule` (`@AllowPlatformOnly()` + `@RequirePermissions(...)` + mandatory `session.mfa_verified === true`):
   - `PlatformHealthService`: checks PG, Redis, R2 `HeadBucket`, active BullMQ worker heartbeats in Redis (`apps/worker` heartbeat every 15s) -> drives `/health/ready` (`200`/`503`); fetches `integration_configs` & recent webhook error rates -> drives `/admin/health` without failing readiness!
   - `WebhookInspectorService`: paginates `webhook_events`, prevents replaying `signature_valid === false`, re-enqueues `webhook-ingestion` with `isReplay: true` + `audit_logs`.
   - `JobRecoveryService`: validates `reason`, enforces reconciliation pre-check for `courier-booking` / `subscription-billing`, re-enqueues job with original `idempotency_key`.
   - `FeatureFlagsService`: Redis-cached (30s TTL) global + `tenant_overrides` evaluator (`sms_enabled`, `ai_enabled`, `paperfly_enabled`, etc.).
   - `AdminUsersService`: blocks non-`PLATFORM_OWNER` from modifying `PLATFORM_OWNER` accounts.

### D. Frontend Tasks
1. Build `(platform)/platform/layout.tsx` super-admin navigation shell.
2. Build all 11 Platform pages `UI-077`–`UI-086`: Overview (App Health vs External Provider matrix), Users, Tenants, Plans, Integrations, Jobs/DLQ (Retry Confirmation Modal requiring >=10 char reason), Webhooks Inspector (sanitized JSON drawer + Replay button), Feature Flags (global + tenant override toggles), Backups & Restore Drills log (`API-148`), Security Events (`DB-020`), and Global Audit Logs (`API-142`).

### E. Database Tasks
1. **Migration `0018_platform_operations.sql`:** Create `DB-121` (`feature_flags`), `DB-122` (`integration_configs`), `DB-123` (`job_failures`), `DB-124` (`backup_records`).
2. Seed default `feature_flags` (`sms_enabled: false`, `paperfly_enabled: false`, `ai_global_enabled: true`, `maintenance_mode: false`) and `integration_configs`.

### F. Integration Tasks
- **Ready to Implement:** Redis worker heartbeats, R2 connectivity probe.

### G. Testing Tasks
- **Unit (`TEST-115`, `116`):** `FeatureFlagsService` tenant override beats global default; `PlatformHealthService` returns `/health/ready = 200` even when Meta/Courier status is `DEGRADED`.
- **Integration (`TEST-117`, `118`):**
  - `OPERATIONS_MANAGER` or `CLIENT_OWNER` calling any `/admin/*` endpoint receives `403`.
  - Un-MFA'd admin session rejected `403 MFA_REQUIRED`.
  - Attempting webhook replay on `signature_valid = false` fails `422`.
  - DLQ failure persisted automatically after job exhausts retries (`TEST-127`).
- **Frontend & E2E (`TEST-119`, `120`):** Trigger job failure -> inspect in `/platform/jobs` -> enter reason -> retry -> job completes & audit log written.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/platform/{platform.module.ts, platform.controller.ts, platform-health.service.ts, feature-flags.service.ts, webhook-inspector.service.ts, job-recovery.service.ts, backups.service.ts}
apps/worker/src/common/dlq-listener.service.ts
apps/web/src/app/(platform)/platform/**
```

### I. Acceptance Criteria
1. All platform actions require platform permissions, verified MFA, and write audit logs.
2. Retries preserve idempotency and reconcile courier/payment jobs safely.
3. App readiness clearly separated from external provider health.

### J. Definition of Done
- [ ] `DB-121`–`124` migrated & seeded cleanly.
- [ ] `API-144`–`150` implemented & Swagger documented.
- [ ] All `UI-077`–`086` screens complete (`bn`/`en`, all 5 UI states).
- [ ] `TEST-115`–`120` & `TEST-127` passing.

### K. Handoff to `PHASE-19`
- **Available:** Feature-flag toggle for `sms_enabled`, DLQ monitor for notification failures.
- **Must Remain Stable:** `/health/ready` contract and `feature_flags` evaluation API.
- **Next Prerequisites:** Notification Centre & multi-instance WebSocket hardening (`PHASE-19`).
