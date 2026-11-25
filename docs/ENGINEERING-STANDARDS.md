# Engineering Standards

**Applies To:** All contributors, reviewers, and coding agents building Operix BD  
**Baseline Stack:** TypeScript 5.x (Strict), Next.js 16, NestJS 12, Drizzle ORM, PostgreSQL 18, BullMQ v6, Zod

---

## 1. Non-Negotiable Code Quality & Security Rules

1. **TypeScript Strict Mode Everywhere:** `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true` (where practical), `"noImplicitOverride": true`. Never use `any`, `@ts-ignore`, or unsafe type assertions (`as unknown as X`) without a documented, localized boundary justification (e.g., third-party webhook raw parse validated immediately by Zod).
2. **Single Validation Source of Truth:** All request DTOs, query DTOs, webhook normalized payloads, BullMQ job payloads, and frontend form schemas live in `packages/contracts` as Zod schemas. Never duplicate validation rules with `class-validator`.
3. **Server-Side Authorization & Tenant Scope:** Every protected endpoint MUST declare `@RequirePermissions(...)` and run inside tenant-scoped context (`TenantDbService.withTenant(tenantId, ...)` or explicitly annotated `@AllowPlatformOnly()`). Never trust `tenantId` from request bodies.
4. **No Fat Controllers or Giant Services:** Controllers only extract context, invoke one application service/use case, and return serialized DTOs. Split domain services once a file exceeds ~300–350 lines or owns multiple distinct aggregates.
5. **No Duplicated Business Logic:** Shared calculations (e.g., BDT poysha order totals, SLA business-minute elapsed computation, Bangladesh phone normalization) belong in dedicated pure domain services/utilities with 100% unit test coverage.
6. **Transactions for Multi-Step State Changes:** Any operation modifying 2+ tables or writing `audit_logs` / `outbox_events` MUST run inside a single PostgreSQL transaction.
7. **Idempotency & Reconciliation:** Commands creating orders, bookings, invoices, payments, refunds, or outbound provider calls MUST enforce `Idempotency-Key` or deterministic unique constraint keys. Never automatically retry an uncertain external booking/payment without reconciling provider state first.
8. **Zero Silent Error Swallowing:** Never write empty `catch {}` blocks. Every caught error must either be transformed into a typed `DomainError` / `IntegrationError`, logged with correlation ID + sanitized metadata, or persisted to `job_failures` / `webhook_events.error_message`.
9. **No Secrets or Raw PII in Logs/Repo:** Never commit `.env` files, API tokens, App Secrets, or real customer CSVs. Configure Pino `redact` paths for `authorization`, `cookie`, `password`, `token`, `secret`, `phone`, `email`, and `address`.
10. **Migrations Only:** Never alter production or staging PostgreSQL tables manually. Every schema or RLS policy change must be a versioned SQL migration in `apps/api/src/core/database/migrations/`, tested forward and verified on a clean database in CI.
11. **No Fake Data or Placeholder "Done":** Never return hardcoded arrays, mock success responses, or stubbed permissions in production code paths. If a third-party provider lacks credentials or approval, enforce the `MANUAL_FALLBACK` workflow or feature flag cleanly and document it.

---

## 2. Git Workflow, Branching & Commit Conventions

- **Branching Strategy (Trunk-Based with Short-Lived Feature Branches):**
  - `main`: Always deployable; protected; requires PR review + green CI (`lint`, `typecheck`, `unit`, `integration`, `build`).
  - `feat/phase-XX-<short-slug>`: Feature/phase vertical slice branches (e.g., `feat/phase-04-client-onboarding`).
  - `fix/<issue-or-slug>`: Bug fixes.
  - `docs/<slug>`: Documentation updates.
- **Conventional Commits Standard:**
  - Format: `<type>(<scope>): <imperative summary>`
  - Types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `perf`, `security`, `migration`
  - Scopes: `api`, `web`, `worker`, `widget`, `contracts`, `ui`, `db`, `docs`, or module code (`mod-04-orders`)
  - Example: `feat(mod-04-orders): enforce idempotency and server-side BDT poysha totals`
- **No Unapproved Mass Refactors:** Keep PRs tightly scoped to one vertical slice or phase task.

---

## 3. Code Review Standards & Checklist

Before approving any PR, reviewers verify:
- [ ] Requirement ID (`REQ-xxx`) and Phase (`PHASE-xx`) linked in PR description.
- [ ] All inputs validated via `@operix/contracts` Zod schemas.
- [ ] Backend permissions (`PERM-xxx`) and resource scopes (`GLOBAL`/`TENANT`/`TEAM`/`ASSIGNED`/`OWN`) enforced on every new endpoint.
- [ ] Every tenant-owned DB access executes through `TenantDbService` (`tenant_id` + RLS context).
- [ ] Financial values stored and computed in integer `BIGINT` BDT poysha minor units (`100 poysha = 1 BDT`).
- [ ] State transitions validated against explicit state machine map (invalid transitions return `422 INVALID_STATE_TRANSITION`).
- [ ] Critical mutations write `audit_logs` (with sensitive fields redacted).
- [ ] UI implements all 5 states (`loading`, `empty`, `error`, `permission-denied`, `success`) + Bangla/English i18n keys.
- [ ] Unit + integration tests (including negative cross-tenant / unauthorized tests) added and passing.
- [ ] OpenAPI spec and affected docs updated if contracts/schemas changed.

---

## 4. Environment Configuration Standards

- Validate all environment variables at startup using Zod (`packages/config`). Fail fast on boot with exact missing key names (never print secret values).
- Maintain `.env.example` files committed in repo with safe dummy values and comments; keep real `.env.local` ignored by `.gitignore`.
- Separate secrets by privilege: Database URL, JWT signing keys, PII AES-256 master key, Secret Manager master key, Meta App Secret, Courier/Payment keys.

---

## 5. Release & Rollback Rules

- Follow expand-and-contract for schema changes: add nullable columns / new tables first, deploy code that writes both/reads safely, backfill, then enforce constraints in a later migration so zero-downtime deployment succeeds.
- Never run `drizzle-kit push` against staging or production — always run versioned `migrate`.
- Always verify `/health/live` and `/health/ready` plus worker heartbeats post-deploy; if smoke checks fail, trigger rollback per [14-PRODUCTION-RUNBOOK.md](file:///C:/Sofof_tech_2026/operix-bd/docs/14-PRODUCTION-RUNBOOK.md).
