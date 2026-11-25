# PHASE-21 — Full Testing, Accessibility & Bug Fixing

### A. Phase Overview
- **Objective:** Execute the complete verification suite across all 20 modules (`TEST-001`–`TEST-140`), all 13 user journeys (`03-USER-JOURNEYS.md`), contract validation, negative cross-tenant/security tests, chaos/reliability recovery drills (Redis drop, worker crash mid-booking, duplicate webhooks), WCAG 2.1 AA accessibility & Bangla/English localization audits, and resolve all P0/P1/P2 defects.
- **Business Value:** Proves the entire Operix BD platform meets production quality gates (`12-TESTING-AND-ACCEPTANCE.md` Gates A & B) with measured test evidence rather than assumptions.
- **Scope:** Full system QA across `apps/web`, `apps/api`, `apps/worker`, `apps/widget`, `packages/contracts`.
- **Dependencies:** `PHASE-20`.
- **Expected Deliverables:** 100% passing Vitest + Playwright + axe-core + chaos reliability suite, zero open P0/P1 bugs, verified OpenAPI contract alignment, and signed Release Gate A & B reports.
- **Estimated Complexity:** High.
- **External Blockers:** Live third-party tests limited to Sandbox/Dev Mode for providers still awaiting external App Review/KYC (documented explicitly per `INTEGRATION-TRACKER.md`).

### B. Exact Implementation Scope
- **Must Be Implemented:** End-to-end execution of `TEST-001`–`TEST-140`, OpenAPI contract drift check (`packages/contracts` vs Swagger output vs RTK Query types), Playwright multi-browser (`Chromium`, `Mobile Chrome 375px`) runs across all critical journeys, `axe-core` WCAG 2.1 AA accessibility scan, `bn`/`en` missing-translation key linter, chaos reliability tests (`outbox` Redis blip, worker `SIGTERM` graceful drain), and bug-fix patches with regression tests.
- **Must NOT Be Implemented:** Deleting/weakening failing assertions to force green CI (`11-DEVELOPMENT-ROADMAP` §10), new unapproved scope features.
- **Reuses:** Entire application codebase & `TEST-STRATEGY.md`.
- **Later Phases Depending on This Phase:** `PHASE-22` (Production Deployment & Launch).

### C. Backend Tasks
1. Run full Vitest Unit + Integration + Contract test suite against clean migrated PostgreSQL 18 + Redis + MinIO containers.
2. Execute Chaos & Reliability tests (`TEST-124`–`127`):
   - Kill Redis momentarily during Order creation -> verify `outbox_events` persists intent and replays once Redis returns.
   - Simulate `SIGTERM` on `apps/worker` mid-job -> verify active job finishes before shutdown without corruption.
   - Simulate timeout on mocked courier API -> verify `UNKNOWN` + reconciliation resolves cleanly without duplicate parcel.
3. Run OpenAPI contract schema verification ensuring zero undocumented or untyped routes exist.
4. Fix all backend bugs discovered during E2E triage and add regression unit/integration tests for each fix.

### D. Frontend Tasks
1. Execute full Playwright E2E suite covering all 13 journeys (`03-USER-JOURNEYS.md`), verifying Loading, Empty, Error, Permission-Denied, and Success states across `/app`, `/portal`, `/platform`, and `widget.js`.
2. Run `@axe-core/playwright` across primary pages verifying contrast ratios, keyboard tab navigation, focus visibility, and ARIA labels (`TEST-136`).
3. Run i18n completeness script checking 100% parity between `messages/en.json` and `messages/bn.json` plus responsive layout checks at `375px` (`portal`) and `1280px` (`app`).
4. Fix UI, state-handling, and responsive defects.

### E. Database Tasks
1. Verify fresh empty-database full migration (`0001`..`0020`) + reference seed execution time and zero schema drift (`drizzle-kit check`).

### F. Integration Tasks
- **Verified in Staging/Sandbox Mode:** Website Live Chat, MinIO/R2, Mailpit/SES, SSLCommerz Sandbox, Steadfast/Pathao/RedX/Meta contract mocks & Dev Mode test accounts.

### G. Testing Tasks
- **Full Catalogue Execution:** `TEST-001`–`TEST-140` (all Unit, Integration, Contract, Frontend, E2E, Security, Reliability, Load, Accessibility, i18n checks).
- **Expected Outcome:** 100% pass rate; zero skipped security/isolation tests; defect burn-down reaches `0 P0`, `0 P1`, `0 critical security findings`.

### H. File-Level Implementation Guidance
```text
apps/web/e2e/                  # Complete Playwright journey & cross-tenant E2E suites
apps/api/test/integration/     # RLS, idempotency, outbox, DLQ, maker-checker suites
scripts/ci/check-i18n.ts       # Parity check between en.json and bn.json
```

### I. Acceptance Criteria
1. All 140 test cases (`TEST-001`–`TEST-140`) pass after final bug-fix commits.
2. Zero P0/P1 defects and zero unmitigated High/Critical CVEs.
3. Fresh DB migration + seed succeeds cleanly in CI.

### J. Definition of Done
- [ ] CI pipeline green across lint, typecheck, unit, integration, contract, E2E, and build.
- [ ] Cross-tenant & security negative suite 100% green.
- [ ] Reliability / chaos recovery tests verified.
- [ ] Accessibility (`axe-core`) & `bn`/`en` localization checks pass.
- [ ] Gates A & B in `RELEASE-CHECKLIST.md` formally signed off.

### K. Handoff to `PHASE-22`
- **Available:** Release-candidate codebase passing all automated tests and security gates.
- **Must Remain Stable:** Release branch/tag commit SHA (`v1.0.0-rc1`).
- **Next Prerequisites:** Production cloud accounts, domains, DNS, secrets, and external approvals ready for `PHASE-22`.
