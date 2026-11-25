# PHASE-20 — Security Hardening, Privacy Compliance & Performance

### A. Phase Overview
- **Objective:** Complete remaining `MOD-018` privacy workflows (`data_requests` export/deletion execution, `api_keys`, retention purge scheduler), conduct full OWASP security hardening, verify PostgreSQL RLS across **every single table**, audit PII masking & log redaction, run `EXPLAIN ANALYZE` query tuning, and execute k6 performance/load tests.
- **Business Value:** Hardens Operix BD against multi-tenant breaches, credential leaks, and traffic spikes prior to release testing and production launch.
- **Scope:** `DB-113`–`DB-115`; `API-143`, `API-151`–`API-152`; RLS coverage sweep, PII redaction audit, retention worker, k6 benchmarks.
- **Dependencies:** `PHASE-19`.
- **Expected Deliverables:** Complete `data_requests` export & anonymization pipeline, `api_keys` management, retention purge cron, verified OWASP & `SECURITY-CHECKLIST.md` audit report, and k6 load test report hitting `< 500 ms` p95 API latency.
- **Estimated Complexity:** High.
- **External Blockers:** Final PDPA 2026 retention duration sign-off by Bangladesh legal counsel (`DEC-B08` — defaults implemented safely via tenant/global configurable retention days).

### B. Exact Implementation Scope
- **Must Be Implemented:** `DataRequestsService` & `privacy.processor.ts` (maker-checker `EXPORT` bundle in private R2 + `DELETION` customer PII anonymization preserving accounting integrity), `ApiKeysService` (SHA-256 hashed secrets, permission-scoped Bearer auth), scheduled retention purge job (`webhook_events > 90d`, `outbox_events > 30d`, expired `report_exports`, configurable inactive messages), full RLS verification script confirming **zero** `TENANT_SCOPED` tables exist without `FORCE ROW LEVEL SECURITY`, Pino log redaction sweep, Helmet/CSP header audit, `EXPLAIN ANALYZE` index verification on Inbox/Orders/Reports, and k6 load tests.
- **Must NOT Be Implemented:** Destructive deletion of immutable `invoices`, `payments`, `courier_settlements`, or `audit_logs` during customer erasure.
- **Reuses:** `AesGcmService`, `StorageService`, `AuditService`, `TenantDbService`, all domain repositories.
- **Later Phases Depending on This Phase:** `PHASE-21` (Full Testing & Bug Fixing), `PHASE-22` (Production Deployment).

### C. Backend Tasks
1. Implement `SecurityModule`:
   - `DataRequestsService` (`API-143`): enforces `requested_by <> approved_by`, runs `data-export` worker generating JSON+CSV archive (`EXPORT`) OR irreversibly wiping PII (`primary_phone_encrypted`, `email_encrypted`, `default_address_encrypted`, `phone_search_hash`, `display_name = 'Deleted Customer'`, `customer_identities`) (`DELETION`).
   - `ApiKeysService` (`API-151`): generates `opx_live_<random>`, shows secret once on create, stores SHA-256 hash, validates Bearer `opx_live_*` in `JwtAuthGuard` scoped to allowed `permissions[]` & `tenant_id`.
   - `RetentionScheduler`: cleans expired `idempotency_keys`, published `outbox_events > 30d`, `webhook_events > 90d`, expired `report_exports` R2 objects, and triggers configurable message retention policy.
2. **RLS & Security Sweep:** Run automated introspection query over `pg_tables` & `pg_policies` proving every table with `tenant_id` has `rowsecurity = true` and `FORCE ROW LEVEL SECURITY`.
3. **Database Performance Tuning:** Capture `EXPLAIN ANALYZE` on Inbox list, Message cursor scroll, Order search, COD queue, and Reports aggregations against 100k+ synthetic rows; add/adjust composite/partial indexes via numbered migration if any seq scan appears.

### D. Frontend Tasks
1. Complete `data_requests` & `api_keys` tabs inside `/app/settings/security` (`UI-059`) and `/portal/settings/business` (export request trigger).
2. Security headers & CSP verification on `apps/web` (`next.config.ts`) preventing inline script XSS and clickjacking (`X-Frame-Options: DENY` on main app).

### E. Database Tasks
1. **Migration `0020_privacy_and_performance_indexes.sql`:** Create/finalize `DB-113`–`DB-115` (`consent_records`, `data_requests`, `api_keys`) with `CHK(requested_by <> approved_by)` + RLS, plus any composite tuning indexes discovered during `EXPLAIN ANALYZE`.

### F. Integration Tasks
- **Ready to Implement:** Private R2 export encryption/cleanup, Sentry PII scrubber verification (`beforeSend`).

### G. Testing Tasks
- **Security (`TEST-105`–`108`, `TEST-128`–`131`):**
  - Automated DB introspection test fails CI if ANY `TENANT_SCOPED` table lacks `FORCE ROW LEVEL SECURITY`.
  - Cross-tenant API key test: Tenant A API key rejected on Tenant B (`403`).
  - Log/Sentry grep check: trigger intentional 422/500 errors with passwords, tokens, and customer phones -> verify ZERO plaintext secrets/phones appear in Pino JSON logs.
  - Maker-checker test: requester cannot approve own `data_requests` (`403`).
- **Load & Performance (`TEST-132`–`134`):**
  - k6 test simulating 200 concurrent staff inbox/order reads + 50 req/s webhook ingestion -> API read p95 `< 500 ms`, zero DB pool exhaustion, Socket.IO propagation `< 3s`.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/security/{security.module.ts, data-requests.controller.ts, data-requests.service.ts, api-keys.controller.ts, api-keys.service.ts, privacy.processor.ts, retention.scheduler.ts}
scripts/security/{verify-rls.sql, k6-load-test.js}
```

### I. Acceptance Criteria
1. 100% of `TENANT_SCOPED` tables pass automated PostgreSQL RLS verification.
2. Zero plaintext secrets or raw PII detected in application logs or Sentry events.
3. k6 load test passes p95 `< 500 ms` read API and `< 3s` realtime event target.
4. Data export & anonymization workflows verified end-to-end with maker-checker enforcement.

### J. Definition of Done
- [ ] `DB-113`–`115` + performance indexes migrated cleanly.
- [ ] `API-143`, `API-151`, `API-152` implemented & Swagger documented.
- [ ] `SECURITY-CHECKLIST.md` signed off completely.
- [ ] `TEST-103`–`108`, `TEST-128`–`134` passing.
- [ ] k6 load test results archived in verification notes.

### K. Handoff to `PHASE-21`
- **Available:** Hardened, tuned, privacy-compliant full platform.
- **Must Remain Stable:** RLS policies, redaction hooks, index definitions.
- **Next Prerequisites:** Comprehensive cross-module regression, Playwright E2E, WCAG accessibility, and i18n verification (`PHASE-21`).
