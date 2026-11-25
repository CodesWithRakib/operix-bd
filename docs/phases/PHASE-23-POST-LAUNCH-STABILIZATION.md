# PHASE-23 — Post-Launch Monitoring, Calibration & Stabilization

### A. Phase Overview
- **Objective:** Stabilize early production operations during the initial 30–60 day pilot window: monitor latency/error/queue/webhook telemetry, audit the first live monthly billing & courier settlement reconciliation cycle, calibrate unvalidated commercial/capacity assumptions (`15-DECISIONS` §3) using real measured pilot data, resolve production edge cases, and prioritize the v1.1 backlog.
- **Business Value:** Turns initial launch into predictable, profitable, SLA-compliant ongoing service operations grounded in measured Bangladesh pilot metrics instead of guesswork.
- **Scope:** Production telemetry audit, first billing & settlement reconciliation, commercial/staff-capacity calibration, incident postmortems, ADR updates, and v1.1 backlog grooming.
- **Dependencies:** `PHASE-22`.
- **Expected Deliverables:** 30-day Pilot Operations & Reliability Report, verified Month-1 Billing & Courier Settlement reconciliation, updated `15-DECISIONS-AND-OPEN-QUESTIONS.md` with validated capacities/pricing, and prioritized v1.1 roadmap.
- **Estimated Complexity:** Medium (Operational rigor & continuous improvement).
- **External Blockers:** Completion of any in-flight Meta App Review, BTRC SMS registration, or Paperfly onboarding initiated earlier.

### B. Exact Implementation Scope
- **Must Be Implemented:** Daily/weekly inspection of `/platform/overview`, `job_failures`, `webhook_events`, `security_events`, and Sentry errors; Month-1 subscription invoice generation & payment reconciliation audit; courier settlement vs COD receivable audit; measured KPI calibration (actual agent throughput, Dhaka-to-Singapore p95 latency, actual COD confirmation & RTO rates); post-incident postmortems; second backup restore drill verification; and rolling activation of newly approved providers (e.g., Meta Live / BTRC SMS / RedX).
- **Must NOT Be Implemented:** Major unreviewed architecture changes without updating ADRs; bypassing migration/CI rules for hotfixes.
- **Reuses:** `14-PRODUCTION-RUNBOOK.md`, `13-OPERATIONS-SOP.md`, `MOD-012` Reports, `MOD-020` Platform Console.
- **Later Phases Depending on This Phase:** Future v1.1+ enhancements (telephony dialer, advanced inventory, international multi-currency expansion).

### C. Backend Tasks
1. Review Pino slow-query logs (`> 300 ms`) and PostgreSQL `pg_stat_statements`; add targeted indexes via forward migrations if needed.
2. Audit `job_failures` & `webhook_events` trends to eliminate transient provider parser bugs or tighten backoff schedules.
3. Verify Month-1 automated recurring billing run (`billing.generate_renewals`) generated exact invoices & validated gateway/manual payments cleanly.
4. Enable newly approved integration feature flags (`sms_enabled`, `paperfly_enabled`, Meta Live mode) sequentially with staging verification first.

### D. Frontend Tasks
1. Collect staff usability feedback (Inbox keyboard flow, COD quick actions, Courier bulk booking) and ship targeted UX ergonomics fixes.
2. Collect Client Portal owner feedback (`UI-060`–`076`) and verify mobile Bangla (`bn`) formatting across seller devices.

### E. Database Tasks
1. Inspect table bloat, autovacuum health, index hit ratios (`> 99%`), and retention job execution (`outbox_events`, `webhook_events` cleanup).
2. Execute Month-1 restore drill verification and log evidence in `backup_records`.

### F. Integration Tasks
- Transition any remaining `PENDING_APPROVAL` providers (Meta App Review, BTRC A2P SMS Sender ID, SSLCommerz live KYC, Paperfly WINGS) to `ACTIVE` as external approvals finalize, updating `INTEGRATION-TRACKER.md`.

### G. Testing Tasks
- Regression test every production hotfix in CI (`Vitest` + `Playwright`) before deploying.
- Verify Month-1 financial reconciliation reports (`Operix Revenue` vs `Seller COD Settlements` = 0 cross-contamination).
- Verify SLA calculation accuracy against real pilot tickets/chats.

### H. File-Level Implementation Guidance
```text
docs/
  15-DECISIONS-AND-OPEN-QUESTIONS.md  # Update with measured pilot capacities, pricing, & closed DECs
  INTEGRATION-TRACKER.md              # Mark newly approved providers ACTIVE
  KNOWN-LIMITATIONS.md                # Retire resolved blockers; document v1.1 backlog items
```

### I. Acceptance Criteria
1. Production availability meets or exceeds `99.5%` target with API read p95 `< 500 ms` from Dhaka.
2. Zero unresolved `P0` security incidents and zero un-reconciled `UNKNOWN` shipments/payments older than 24h.
3. Month-1 invoices, payments, and courier COD settlements reconcile 100%.
4. Unvalidated assumptions in `15-DECISIONS` §3 updated with actual pilot evidence.

### J. Definition of Done
- [ ] 30-day telemetry, latency, queue, and security audit completed.
- [ ] First monthly billing & courier COD settlement cycle audited 100%.
- [ ] All post-launch hotfixes covered by regression tests in CI.
- [ ] Month-1 restore drill passed and logged in `backup_records`.
- [ ] `15-DECISIONS-AND-OPEN-QUESTIONS.md` & `INTEGRATION-TRACKER.md` updated with pilot reality.
- [ ] v1.1 extension backlog groomed cleanly for Product Owner review.

### K. Handoff to v1.1 Evolution
- **Available:** Stable, production-proven Operix BD v1.0 serving live Bangladeshi e-commerce brands across all 20 modules.
- **Must Remain Stable:** Multi-tenant isolation guarantees, minor-unit financial integrity, idempotency & audit immutability.
- **Next Steps:** Evaluate v1.1 roadmap candidates (cloud telephony adapter, WooCommerce/Shopify webhook order sync, multi-warehouse inventory, advanced BI cohorts) via standard ADR & Phase planning protocol.
