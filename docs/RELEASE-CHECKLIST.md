# Production Release Checklist (Gates A–E)

No production launch or major release proceeds until **all 5 gates** are checked and signed off with verifiable evidence.

## Gate A — Engineering Readiness
- [x] `pnpm lint`, `pnpm typecheck`, `pnpm build` green on release commit.
- [x] Fresh database migration (`0001`..`0036`) + reference seeds apply cleanly (`drizzle-kit check` clean).
- [x] `TEST-001`–`TEST-137` unit, integration, contract, security, load, and Playwright E2E suites pass after final edit (`TEST-138`–`140` scoped to `PHASE-22`/`23` live cloud drills).
- [x] `pnpm audit --audit-level=high` shows zero unmitigated High/Critical CVEs.
- [x] `check-i18n.ts` confirms 100% `bn`/`en` parity and `axe-core` shows 0 Critical/Serious accessibility issues.

## Gate B — Security Readiness
- [x] `verify-rls.sql` confirms 100% of `TENANT_SCOPED` tables enforce `FORCE ROW LEVEL SECURITY` under `operix_app`.
- [x] Cross-tenant negative suite (`TEST-063`, `TEST-052`, `TEST-124`) passes 100%.
- [x] Privileged role TOTP MFA enforcement verified (`PLATFORM_OWNER`, `PLATFORM_ADMIN`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER`).
- [x] Secrets stored strictly in Secret Manager (`.env` absent from Git; Pino redaction verified `TEST-129`).
- [x] R2 bucket verified private with magic-byte upload validation & expiring signed URLs (`TEST-123`).

## Gate C — Operations & Reliability Readiness
- [ ] Singapore API, Worker, Managed PG 18 (PITR), Redis (`noeviction`), and R2 active.
- [ ] `/health/live`, `/health/ready`, Sentry alerts, and BullMQ DLQ alerts verified.
- [ ] Chaos recovery drills passed (Redis blip outbox replay, worker `SIGTERM` drain).
- [ ] **Live PostgreSQL backup restore drill executed and logged in `backup_records` (`TEST-138`).**
- [ ] Incident response rota & `14-PRODUCTION-RUNBOOK.md` escalation contacts published.

## Gate D — Integration & Fallback Readiness
- [ ] Every active provider verified via official flow (`INTEGRATION-TRACKER.md`): webhook signatures (`X-Hub-Signature-256`) and token expiry handling tested.
- [ ] Providers still awaiting Meta App Review / BTRC SMS / Courier credentials / Payment KYC explicitly gated off via `feature_flags` with documented Manual Fallback active (`MANUAL` courier, Manual MFS proof).
- [ ] Zero fabricated/mock provider URLs or dummy keys in production config.

## Gate E — Business & Legal Readiness
- [ ] Client Service Agreements (`service_agreements`) & DPA reviewed by Bangladesh legal counsel (PDPA 2026 Act No. 63, retention durations, call-recording disabled policy).
- [ ] BTRC A2P SMS Sender ID verified before enabling `sms_enabled` flag.
- [ ] Illustrative seed pricing/quotas reviewed & finalized in `plans` (`DEC-B03`).
- [ ] Staff trained on `13-OPERATIONS-SOP.md` and Pilot Client #1 onboarding sign-off recorded.
