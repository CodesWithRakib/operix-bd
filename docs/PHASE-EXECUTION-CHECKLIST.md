# Phase Execution Checklist

Use this checklist before starting and before signing off each phase (`PHASE-00` through `PHASE-23` under `docs/phases/`).

## Before Starting Phase (`PHASE-XX`)
- [ ] Read [docs/README.md](file:///C:/Sofof_tech_2026/operix-bd/docs/README.md), [PHASE-EXECUTION-GUIDE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-GUIDE.md), and target `docs/phases/PHASE-XX-*.md`.
- [ ] Read every linked module specification (`docs/modules/MOD-XXX-*.md`).
- [ ] Inspect Git branch, recent commits, database migrations, and passing CI baseline.
- [ ] Verify previous phase Section K handoff prerequisites and check `INTEGRATION-TRACKER.md` / `15-DECISIONS-AND-OPEN-QUESTIONS.md`.

## For Every Vertical Slice in Phase
- [ ] Zod contracts, enums, and DTO schemas added in `packages/contracts`.
- [ ] Drizzle schema + numbered SQL migration + PostgreSQL RLS policy (`verify-rls.sql`) added (`DATABASE-DESIGN.md`).
- [ ] Server-side `@RequirePermissions` (`PERM-xxx`), scope, and `@RequireEntitlement` checks enforced.
- [ ] Money fields stored/computed in integer BDT poysha minor units (`BIGINT`).
- [ ] State transitions validated explicitly (`INVALID_STATE_TRANSITION`).
- [ ] Sensitive mutations emit redacted `audit_logs` entry.
- [ ] Side-effecting mutations enforce `Idempotency-Key` and transactional `outbox_events`.
- [ ] UI screens implement all 5 states (`loading`, `empty`, `error`, `permission-denied`, `success`), responsive layout, `axe-core` accessibility, and `bn`/`en` translations.
- [ ] Unit, integration (including negative cross-tenant/RBAC), contract, and Playwright E2E tests added (`TEST-xxx`).

## Before Phase Sign-Off (Definition of Done)
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm build` pass cleanly (zero `any`, zero ignored errors).
- [ ] Fresh DB migration (`0001`..current) + seeds + `drizzle-kit check` pass.
- [ ] `verify-rls.sql` passes 100%.
- [ ] All phase `TEST-xxx` unit, integration, frontend, security, and E2E suites pass after the final edit.
- [ ] Swagger/OpenAPI output matches `API-CATALOGUE.md`.
- [ ] `SECURITY-CHECKLIST.md` per-PR/phase items verified.
- [ ] Phase summary documents changed files, migrations, tests, and any external blockers honestly (no fake completed placeholders).
