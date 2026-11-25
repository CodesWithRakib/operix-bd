# MOD-020 (`M20`) — Platform Administration & System Operations

**Execution Phase:** `PHASE-03` (Admin RBAC base) & `PHASE-18` (Full Super-Admin Console) | **Requirements:** `REQ-115`–`REQ-120` | **Database Tables:** `DB-121`–`DB-124`, `DB-049`, `DB-001`, `DB-007`, `DB-034`

---

## 1. Module Purpose
Provides the super-admin `/platform/*` governance plane for configuring global platform policies, subscription plan definitions, feature flags, global integration health, webhook event inspection and safe replay, BullMQ dead-letter job inspection and retry, system health diagnostics, backup drill tracking, and maintenance mode.

## 2. Business Objectives
- Allow platform engineers and admins to diagnose and recover webhook/queue/integration failures safely without SSHing into production databases.
- Provide unambiguous separation between internal application health and external provider degradation.

## 3. Actors & Permissions
- `PLATFORM_OWNER`: Full `PERM-001`–`PERM-011`.
- `PLATFORM_ADMIN`: `PERM-001`–`PERM-011` (cannot delete or demote `PLATFORM_OWNER` accounts).
- **All Other Roles (including Client Users & Ops Executives):** Completely denied (`403 PERMISSION_DENIED` on every `/admin/*` and `/platform/*` endpoint).

## 4. Functional Requirements
- `REQ-115`: Global platform settings (`API-150`), maintenance mode controls, subscription plans (`MOD-002`), and global/per-tenant `feature_flags` (`API-147`).
- `REQ-116`: Global provider health view across Meta Graph API, WhatsApp Cloud, Pathao/Steadfast/RedX/Paperfly, SSLCommerz, Email/SMS, and AI adapters (`integration_configs`).
- `REQ-117`: Searchable `webhook_events` inspector displaying sanitized payloads and controlled idempotent replay (`API-145`).
- `REQ-118`: BullMQ queue backlog & `job_failures` dead-letter console (`API-146`) requiring confirmation and operator reason before retry; blocks blind retry on reconciliation-required courier/payment jobs without explicit reconciliation check.
- `REQ-119`: Composite `/health/live`, `/health/ready`, and `/admin/health` (`API-144`) clearly separating PostgreSQL/Redis/R2 infrastructure health from external API status.
- `REQ-120`: Automated backup metadata & restore-drill evidence log (`backup_records` `API-148`) plus global user/tenant administration (`API-149`, `API-035`).

## 5. Detailed User Stories
- As a **Platform Admin**, after fixing a bug in the Steadfast webhook parser, I open `/platform/webhooks`, filter `status = 'FAILED'`, inspect the sanitized payload, enter reason `"Deploy fix #412"`, and replay 14 events idempotently without duplicating deliveries.
- As a **Platform Owner**, after our quarterly staging restore drill, I log the verified `RPO = 5 min`, `RTO = 38 min` evidence record in `/platform/backups` (`API-148`).

## 6. Complete User Workflows
1. **Safe Job Retry (`API-146`):** Admin opens `/platform/jobs` -> selects `DEAD_LETTERED` job -> clicks Retry -> enters mandatory `reason` (`>= 10 chars`) -> backend checks if `queueName === 'courier-booking'` or `'subscription-billing'`: if reconciliation-pending, invokes reconciliation check first rather than double-charging/double-booking -> re-enqueues BullMQ job with original `idempotency_key`, updates `job_failures.status = 'RETRIED'`, logs `platform.job_retried` audit entry.
2. **Webhook Replay (`API-145`):** Admin replays failed `webhook_events` row -> verifies `signature_valid === true` (refuses to replay forged signature events unless explicit platform override!) -> re-enqueues `webhook-ingestion` job with `isReplay: true`.

## 7. Frontend Pages & Components
- `UI-077`–`UI-086` (`/platform/overview`, `/users`, `/tenants`, `/plans`, `/integrations`, `/jobs`, `/webhooks`, `/feature-flags`, `/backups`, `/security-events`, `/audit-logs`).

## 8. Backend Modules & Services
- `modules/platform/`: `platform.controller.ts`, `platform-health.service.ts`, `feature-flags.service.ts`, `webhook-inspector.service.ts`, `job-recovery.service.ts`, `backups.service.ts`, `health.controller.ts`.

## 9. Database Entities & Relationships
- `DB-121` `feature_flags`, `DB-122` `integration_configs`, `DB-123` `job_failures`, `DB-124` `backup_records`, `DB-049` `webhook_events`.

## 10. API Endpoints
`API-035`, `API-036`, `API-144`–`API-150`.

## 11. Request DTOs
- `ToggleFeatureFlagDto: { defaultEnabled?, tenantOverrides? }`, `RetryJobDto: { reason: string(10..500) }`, `ReplayWebhookDto: { reason: string(10..500) }`, `LogRestoreDrillDto`, `UpdatePlatformSettingsDto`.

## 12. Response DTOs
- `SystemHealthDto: { app: { db: 'UP'|'DOWN', redis: 'UP'|'DOWN', r2: 'UP'|'DOWN', workersActive: number }, providers: ProviderHealthDto[] }`
- `JobFailureDto`, `WebhookEventDto` (strictly sanitized payloads; raw secrets never present).

## 13. Validation Rules
- Dangerous retries, replays, tenant suspensions, and maintenance toggles require `reason` (`>= 10` chars) and UI `ConfirmDialog`.
- Feature flag keys validated `^[a-z0-9_]+$`.

## 14. Business Rules
- Health check `/health/ready` returns `503` ONLY when core PostgreSQL or Redis fails (or during graceful shutdown), NEVER because a third-party API (e.g., Pathao) is slow — external degradation reports `DEGRADED` inside `/admin/health` without triggering PaaS restart loops!
- Cannot replay `webhook_events` where `signature_valid === false`.

## 15. State Transitions
- `job_failures`: `DEAD_LETTERED` -> `RETRIED` -> `RESOLVED` (or back to `DEAD_LETTERED` if fails again).
- `webhook_events`: `FAILED` -> `QUEUED` (via replay) -> `PROCESSED`.

## 16. Error & Edge Cases
- Bulk retrying 50 failed courier jobs -> each job checks `shipments` reconciliation first so already-booked parcels are never double-booked.
- Platform Admin tries to suspend `PLATFORM_OWNER` -> rejected (`403 PERMISSION_DENIED`).

## 17. Loading, Empty, Success & Failure UI States
- Separate Core Infrastructure cards vs External Provider cards on `/platform/overview`; confirmation dialogs with mandatory reason box; clear DLQ empty banner (`"Zero failed background jobs"`).

## 18. Notifications & Events
- Critical P0 alert dispatched to Platform Owner/Admin if PG/Redis degrades or DLQ spikes > threshold.

## 19. Background Jobs
- Periodic provider health probe (`integration_configs`) updating connection/API availability telemetry.

## 20. Security & Tenant-Isolation Requirements
- Every `/admin/*` endpoint enforces `@AllowPlatformOnly()` + `@RequirePermissions(...)` + mandatory TOTP MFA (`session.mfa_verified === true`); client users and non-admin staff receive `403`.

## 21. Audit Logging Requirements
- Audited: `platform.settings_updated`, `platform.flag_updated`, `platform.job_retried`, `platform.webhook_replayed`, `platform.user_updated`, `platform.restore_drill_logged`, `clients.suspended`.

## 22. Unit Tests
- `TEST-115` (Unit): `FeatureFlagsService` resolves tenant-specific override precedence over global default.
- `TEST-116` (Unit): `PlatformHealthService` isolates external provider downtime from `/health/ready` readiness probe.

## 23. Integration Tests
- `TEST-117` (Integration): Non-admin (`OPERATIONS_EXECUTIVE`, `CLIENT_OWNER`) calling any `/admin/*` endpoint receives `403 PERMISSION_DENIED`.
- `TEST-118` (Integration): `POST /admin/webhooks/:id/replay` rejects unsigned (`signature_valid=false`) events (`422`) and replays valid failed events idempotently.

## 24. E2E Tests
- `TEST-119` (Frontend): `/platform/jobs` Retry modal enforces >=10 char reason before enabling submit.
- `TEST-120` (E2E): Simulate DLQ failure -> Platform Admin inspects in `/platform/jobs` -> enters reason -> retries -> job completes & audit log records action.

## 25. Acceptance Criteria
- Global actions require platform perms + MFA + audit; retries prevent duplicate side effects; health separates app vs external providers; dangerous ops require reason + confirmation.

## 26. Dependencies on Other Modules
- Governs `MOD-002`, `MOD-003`, `MOD-006`, `MOD-013`, `MOD-015`, `MOD-018`.

## 27. External Integration Dependencies
- Hosting metrics/health probes; Sentry/observability links.

## 28. Definition of Done
- `DB-121`–`124` migrated, `/health/live` & `/health/ready` + `/platform/*` (`UI-077`–`086`) complete, `TEST-115`–`120` passing.
