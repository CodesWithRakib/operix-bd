# PHASE-00 — Repository Audit, Requirements Finalization & Technical Decisions

### A. Phase Overview
- **Objective:** Establish a verified, conflict-free documentation and architectural baseline before writing application code.
- **Business Value:** Eliminates costly mid-build schema rewrites, multi-tenancy leaks, and inconsistent validation stacks.
- **Scope:** Documentation audit (`00-DOCUMENTATION-AUDIT.md`), ADR validation (`ADR-001`–`ADR-020`), stack compatibility freeze, and open business decision tracking.
- **Dependencies:** None (Entry phase).
- **Expected Deliverables:** Complete audited `docs/` suite, `docs/phases/PHASE-00`–`PHASE-23`, signed-off `ADR-011` (Drizzle vs TypeORM decision), Git repository initialized.
- **Estimated Complexity:** Medium (Architecture & Product alignment).
- **External Blockers:** None for starting `PHASE-01`; Product Owner confirmations (`DEC-B01`–`B08`, `DEC-I01`–`I05`) have safe reversible defaults recorded in [15-DECISIONS-AND-OPEN-QUESTIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/15-DECISIONS-AND-OPEN-QUESTIONS.md).

### B. Exact Implementation Scope
- **Must Be Implemented:** Final review of `00-DOCUMENTATION-AUDIT.md`, confirmation of `ADR-011`..`ADR-020`, Git initialization (`git init` + branch protection setup), and validation of local workstation prerequisites (Node.js 22+, pnpm 9+, Docker Desktop).
- **Must NOT Be Implemented:** Application source code (`apps/*`, `packages/*`), PostgreSQL migrations, or third-party provider registrations.
- **Reuses:** All 18 baseline docs upgraded into the complete blueprint pack.
- **Later Phases Depending on This Phase:** `PHASE-01` through `PHASE-23`.

### C. Backend Tasks
1. Confirm Node.js `>=22.12` LTS compatibility with NestJS 12 ESM, `nestjs-zod`, Drizzle ORM, and BullMQ v6.
2. Freeze canonical API response/error envelope and BDT poysha integer money rules (`API-STANDARDS.md`).
3. Confirm Pino redaction policy and secret management rules (`10-SECURITY-PRIVACY-COMPLIANCE.md`).

### D. Frontend Tasks
1. Confirm Next.js 16 + React 19 + Tailwind CSS v4 `@theme` + shadcn/ui + RTK Query v2 + `next-intl` architecture (`FRONTEND-ARCHITECTURE.md`).
2. Review canonical route tree (`07-UI-ROUTES-AND-SCREENS.md`) and confirm all 13 role navigation menus.

### E. Database Tasks
1. Review `DATABASE-DESIGN.md` (`DB-001`–`DB-124`) ownership tiers (`TENANT_SCOPED`, `PLATFORM_INTERNAL`, `GLOBAL_REFERENCE`, `SYSTEM_INFRA`) and PostgreSQL RLS design.
2. Verify BD phone normalization & HMAC-SHA256 blind-index design (`ADR-016`).

### F. Integration Tasks
- **Ready to Implement:** Architecture baseline and adapter interface specifications.
- **Requires Owner/Manual Action (Non-Blocking Now):** Initiate Meta Business Verification and SSLCommerz / Courier commercial paperwork in parallel so approvals arrive before `PHASE-07`/`PHASE-11`/`PHASE-16`.

### G. Testing Tasks
- **Documentation & Consistency Verification:** Confirm zero contradictions between PRD requirements (`REQ-001`–`120`), DB tables (`DB-001`–`124`), API endpoints (`API-001`–`154`), Permissions (`PERM-001`–`105`), and UI screens (`UI-001`–`086`).
- **Expected Outcome:** 100% traceability coverage in `REQUIREMENT-TRACEABILITY.md` and green Markdown link validation.

### H. File-Level Implementation Guidance
```text
operix-bd/
  .gitignore                  # Node, Next.js, Turbo, .env*, coverage exclusions
  docs/                       # Complete audited documentation pack & phases/
```

### I. Acceptance Criteria
1. `00-DOCUMENTATION-AUDIT.md` signed off with all audit contradictions (`AUD-C01`–`C06`) resolved.
2. Technical Lead confirms `ADR-011`–`ADR-020` (specifically ORM choice and Node 22 runtime).
3. Business Owner reviews `DEC-B01`–`DEC-I05` schedule and approves default fallbacks for unconfirmed items.

### J. Definition of Done
- [ ] Backend contracts & standards frozen (`API-STANDARDS.md`, `BACKEND-ARCHITECTURE.md`).
- [ ] Frontend design system & route tree frozen (`FRONTEND-ARCHITECTURE.md`, `07-UI-ROUTES-AND-SCREENS.md`).
- [ ] Database schema & RLS spec approved (`DATABASE-DESIGN.md`).
- [ ] Permissions (`05-PERMISSIONS-RBAC.md`) verified.
- [ ] Documentation consistency checks pass cleanly.
- [ ] Security & privacy baseline reviewed (`10-SECURITY-PRIVACY-COMPLIANCE.md`).
- [ ] No placeholder claims of external integrations marked complete.

### K. Handoff to `PHASE-01`
- **Available:** Complete engineering blueprint, ADRs, conventions, and stable IDs.
- **Must Remain Stable:** Monorepo layout (`apps/web`, `apps/api`, `apps/worker`, `apps/widget`, `packages/contracts`, `packages/ui`, `packages/config`), money minor units, UTC timestamps.
- **Next Prerequisites:** Node.js 22.12+, `pnpm 9+`, Docker running locally.
