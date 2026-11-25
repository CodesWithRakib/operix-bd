# Operix BD — Master Documentation Index

**Version:** 2.0.0 (Audited, Complete Implementation Blueprint)  
**Status:** Documentation Complete — Ready for `PHASE-00` Sign-Off & `PHASE-01` Execution  
**Market & Channels:** Bangladesh Social-Commerce Sellers (Facebook Messenger, Instagram Messaging, Website Live Chat, WhatsApp Business Cloud API)  
**Scope:** All 20 Modules (`MOD-001`–`MOD-020`) delivered via 24 Dependency-Ordered Phases (`PHASE-00`–`PHASE-23`)

---

## 1. Documentation Map

### Foundation, Audit & Decisions
| Document | Purpose |
|---|---|
| [00-DOCUMENTATION-AUDIT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/00-DOCUMENTATION-AUDIT.md) | Baseline repository & documentation audit resolving contradictions (`AUD-C01`–`C06`) and gaps (`AUD-G01`–`G10`) |
| [01-PRODUCT-REQUIREMENTS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/01-PRODUCT-REQUIREMENTS.md) | Vision, boundaries, 13 roles + 2 system identities, product invariants, `REQ-001`–`120`, NFRs |
| [15-DECISIONS-AND-OPEN-QUESTIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/15-DECISIONS-AND-OPEN-QUESTIONS.md) | `ADR-001`–`ADR-020` (with evaluated alternatives/trade-offs) & Owner Confirmation Tracker (`DEC-B01`–`I05`) |
| [KNOWN-LIMITATIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/KNOWN-LIMITATIONS.md) | External provider blockers, manual fallbacks, deferred v1 scope, unvalidated assumptions |
| [16-GLOSSARY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/16-GLOSSARY.md) | Canonical product, engineering, Meta, courier, and Bangladesh regulatory terminology |

### Architecture, Database, API, Frontend & Security Blueprints
| Document | Purpose |
|---|---|
| [08-SYSTEM-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/08-SYSTEM-ARCHITECTURE.md) | Evaluated 2026 stack (Next.js 16, NestJS 12, Drizzle + PG 18 RLS, BullMQ v6, Cloudflare R2, Singapore) |
| [BACKEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/BACKEND-ARCHITECTURE.md) | NestJS 12 modular monolith + `apps/worker`, guards, RLS transactions, auth/MFA, Socket.IO, BullMQ DLQ |
| [FRONTEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/FRONTEND-ARCHITECTURE.md) | Next.js 16 App Router, Tailwind v4 + shadcn/ui design tokens, RTK Query, RHF+Zod, `bn`/`en` i18n, a11y |
| [DATABASE-DESIGN.md](file:///C:/Sofof_tech_2026/operix-bd/docs/DATABASE-DESIGN.md) | Complete PostgreSQL 18 physical schema (`DB-001`–`124`), ownership tiers, RLS policies, indexes, migrations |
| [04-DATABASE-ERD.md](file:///C:/Sofof_tech_2026/operix-bd/docs/04-DATABASE-ERD.md) | Corrected Mermaid ERD & table ownership classification summary |
| [05-PERMISSIONS-RBAC.md](file:///C:/Sofof_tech_2026/operix-bd/docs/05-PERMISSIONS-RBAC.md) | 8-step auth pipeline, `PERM-001`–`105`, complete 13-role matrix, maker-checker rules |
| [API-STANDARDS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/API-STANDARDS.md) | `/api/v1` envelopes, error codes, BDT poysha rules, cursor/offset pagination, idempotency, rate limits, WS contracts |
| [API-CATALOGUE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/API-CATALOGUE.md) | Complete endpoint contract table (`API-001`–`154`) across all 20 modules |
| [06-API-CONTRACTS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/06-API-CONTRACTS.md) | Quick reference API contract examples & webhook ingestion pipeline |
| [07-UI-ROUTES-AND-SCREENS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/07-UI-ROUTES-AND-SCREENS.md) | Deduplicated route tree across `/app`, `/portal`, `/platform`, Auth, and 13-role navigation |
| [SCREEN-SPECIFICATIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/SCREEN-SPECIFICATIONS.md) | Detailed per-screen blueprint (`UI-001`–`086` + `WIDGET-001`) |
| [09-INTEGRATION-SPECIFICATIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/09-INTEGRATION-SPECIFICATIONS.md) | 19-point specs: Meta Messenger, IG, WhatsApp Cloud, Widget, BD Couriers, SSLCommerz/MFS, BTRC SMS, AI, R2 |
| [INTEGRATION-TRACKER.md](file:///C:/Sofof_tech_2026/operix-bd/docs/INTEGRATION-TRACKER.md) | Live status matrix separating `READY_TO_IMPLEMENT` vs `REQUIRES_PROVIDER_APPROVAL` / credentials |
| [10-SECURITY-PRIVACY-COMPLIANCE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/10-SECURITY-PRIVACY-COMPLIANCE.md) | 8-vector threat model, OWASP Top 10 mapping, BD PDPA 2026 & BTRC legal verification checklist |
| [SECURITY-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/SECURITY-CHECKLIST.md) | Actionable pre-PR, per-phase, and pre-launch security gates |

### Engineering Governance, Testing, Traceability & Operations
| Document | Purpose |
|---|---|
| [ENGINEERING-STANDARDS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/ENGINEERING-STANDARDS.md) | Strict TypeScript, SOLID boundaries, PR checklist, branching, commits, migration rules |
| [CODING-CONVENTIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/CODING-CONVENTIONS.md) | Naming, Zod contracts, Drizzle RLS, RTK Query, Tailwind/shadcn, Vitest conventions |
| [TEST-STRATEGY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/TEST-STRATEGY.md) | Full test pyramid + `TEST-001`–`140` catalogue |
| [12-TESTING-AND-ACCEPTANCE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/12-TESTING-AND-ACCEPTANCE.md) | Release readiness criteria and production quality gates |
| [REQUIREMENT-TRACEABILITY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/REQUIREMENT-TRACEABILITY.md) | Complete end-to-end RTM (`REQ -> MOD -> API -> UI -> DB -> TEST -> PHASE`) |
| [ENVIRONMENT-AND-DEPLOYMENT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/ENVIRONMENT-AND-DEPLOYMENT.md) | Local Docker setup, `.env` contracts, CI/CD pipelines, Singapore hosting topology & rollback |
| [RELEASE-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/RELEASE-CHECKLIST.md) | Actionable Gates A–E production release sign-off |
| [13-OPERATIONS-SOP.md](file:///C:/Sofof_tech_2026/operix-bd/docs/13-OPERATIONS-SOP.md) | Staff operations, onboarding, inbox, COD, courier, QA, and escalation matrix |
| [14-PRODUCTION-RUNBOOK.md](file:///C:/Sofof_tech_2026/operix-bd/docs/14-PRODUCTION-RUNBOOK.md) | Deployment order, health checks, P0–P3 incidents, DLQ recovery, restore drills, key rotation |
| [03-USER-JOURNEYS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/03-USER-JOURNEYS.md) | All 13 end-to-end business workflows and exception handling |
| [11-DEVELOPMENT-ROADMAP.md](file:///C:/Sofof_tech_2026/operix-bd/docs/11-DEVELOPMENT-ROADMAP.md) | 24-phase execution roadmap mapping |
| [PHASE-EXECUTION-GUIDE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-GUIDE.md) | Developer/coding-agent workflow for executing phases safely |
| [PHASE-EXECUTION-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-CHECKLIST.md) | Per-phase execution & DoD verification checklist |

---

## 2. All 20 Module Specifications (`docs/modules/`)
See [02-MODULE-SPECIFICATIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/02-MODULE-SPECIFICATIONS.md) for the clickable table linking `MOD-001` through `MOD-020`, each authored with all 28 engineering specification sections.

---

## 3. All 24 Phase Execution Blueprints (`docs/phases/`)
See [11-DEVELOPMENT-ROADMAP.md](file:///C:/Sofof_tech_2026/operix-bd/docs/11-DEVELOPMENT-ROADMAP.md) for the complete index linking `PHASE-00` through `PHASE-23`, each containing sections **A–K** (Overview, Scope, Backend, Frontend, Database, Integrations, Testing, File Guidance, Acceptance Criteria, Definition of Done, Handoff).

---

## 4. Recommended Reading Order

1. `00-DOCUMENTATION-AUDIT.md` & `15-DECISIONS-AND-OPEN-QUESTIONS.md`
2. `01-PRODUCT-REQUIREMENTS.md` & `03-USER-JOURNEYS.md`
3. `08-SYSTEM-ARCHITECTURE.md`, `BACKEND-ARCHITECTURE.md`, `FRONTEND-ARCHITECTURE.md`
4. `DATABASE-DESIGN.md` & `05-PERMISSIONS-RBAC.md`
5. `API-STANDARDS.md`, `API-CATALOGUE.md`, `SCREEN-SPECIFICATIONS.md`
6. `09-INTEGRATION-SPECIFICATIONS.md`, `INTEGRATION-TRACKER.md`, `10-SECURITY-PRIVACY-COMPLIANCE.md`
7. `ENGINEERING-STANDARDS.md`, `CODING-CONVENTIONS.md`, `TEST-STRATEGY.md`, `REQUIREMENT-TRACEABILITY.md`
8. `PHASE-EXECUTION-GUIDE.md` -> execute `docs/phases/PHASE-00` through `PHASE-23` sequentially alongside `docs/modules/MOD-XXX-*.md`.

---

## 5. How to Update Documentation

Any schema, API, permission, or architectural change MUST update:
1. Relevant `ADR-xxx` in `15-DECISIONS-AND-OPEN-QUESTIONS.md`
2. Affected module doc (`docs/modules/MOD-XXX-*.md`) and canonical specs (`DATABASE-DESIGN.md`, `API-CATALOGUE.md`, `05-PERMISSIONS-RBAC.md`, `SCREEN-SPECIFICATIONS.md`)
3. Affected `docs/phases/PHASE-XX-*.md` and `REQUIREMENT-TRACEABILITY.md`

---

## 6. Current Project Status

- **Codebase Status:** Greenfield (0 application code files; documentation-first phase complete).
- **Recommended Next Action:** Begin **`PHASE-01` (Project Foundation & Development Environment)** following [PHASE-01-PROJECT-FOUNDATION.md](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-01-PROJECT-FOUNDATION.md) after Product Owner reviews `PHASE-00` baseline (`15-DECISIONS-AND-OPEN-QUESTIONS.md`).
