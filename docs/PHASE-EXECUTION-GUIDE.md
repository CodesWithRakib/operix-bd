# Phase Execution Guide (For Developers & Coding Agents)

This guide defines the exact workflow for building Operix BD phase-by-phase (`PHASE-00` through `PHASE-23`) without inventing requirements, drifting from contracts, or skipping quality gates.

---

## 1. Before Starting Any Phase (`PHASE-XX`)

1. **Read the Core Reference Anchors:**
   - [docs/README.md](file:///C:/Sofof_tech_2026/operix-bd/docs/README.md) (Index & status)
   - [docs/ENGINEERING-STANDARDS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/ENGINEERING-STANDARDS.md) & [docs/CODING-CONVENTIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/CODING-CONVENTIONS.md)
   - The target phase file: `docs/phases/PHASE-XX-*.md`
   - Every linked `docs/modules/MOD-XXX-*.md` referenced by that phase
2. **Inspect Repo & Verify Prerequisites:**
   - Confirm the previous phase's **Section K (Handoff)** prerequisites and green CI status.
   - Check `15-DECISIONS-AND-OPEN-QUESTIONS.md` & `INTEGRATION-TRACKER.md` for any phase-specific owner confirmation or external dependency status.
3. **Never Jump Ahead or Alter Scope Silently:**
   - Implement strictly what Section B ("What must be implemented") specifies; leave deferred features out (`What must not be implemented`).

---

## 2. Vertical-Slice Execution Order Within a Phase

Execute each feature inside the phase as a clean vertical slice:
1. **Contracts First:** Define/update Zod schemas, enums, and DTO types in `packages/contracts` (`API-STANDARDS.md`).
2. **Database Layer:** Create numbered Drizzle schema + SQL migration + RLS policy (`DATABASE-DESIGN.md`), verify forward migration on clean DB.
3. **Backend Service & API:** Implement module services, repository queries via `TenantDbService`, guards (`@RequirePermissions`, `@RequireEntitlement`), `AuditService`, `OutboxService`, and Swagger decorators.
4. **Worker / Realtime (If Applicable):** Implement BullMQ processors and Socket.IO broadcasts.
5. **Frontend UI:** Implement App Router page, RTK Query endpoints, RHF+Zod forms, `bn`/`en` translations, and all 5 UI states (`loading`, `empty`, `error`, `permission-denied`, `success`).
6. **Tests & Verification:** Write and run every Unit, Integration (including negative cross-tenant/RBAC), Frontend, and E2E test listed in Section G (`TEST-xxx`).

---

## 3. Mandatory Verification Gate Before Completing a Phase

A phase may ONLY be marked complete when ALL items in **Section J (Definition of Done)** and [PHASE-EXECUTION-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-CHECKLIST.md) pass after the **last** code edit:
- `pnpm lint && pnpm typecheck && pnpm build` pass with zero errors.
- Fresh DB migration & RLS introspection (`verify-rls.sql`) pass.
- All unit, integration, contract, and Playwright E2E tests for the phase pass without skipped security assertions.
- Swagger OpenAPI docs match `API-CATALOGUE.md`.
- Any newly surfaced external blocker or schema adjustment is recorded back into `INTEGRATION-TRACKER.md` or `15-DECISIONS-AND-OPEN-QUESTIONS.md`.
