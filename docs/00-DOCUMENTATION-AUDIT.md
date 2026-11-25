# 00 — Master Documentation Audit Report

**Audit Date:** 2026-11-25  
**Scope:** Full repository inspection (`c:\Sofof_tech_2026\operix-bd`) and audit of all 18 existing Markdown files in `docs/`  
**Status:** Baseline audit completed prior to documentation remediation and blueprint expansion

---

## 1. Repository State Inspection

| Aspect | Observed State | Implication |
|---|---|---|
| Version Control (`.git`) | Not initialized | No commit history or branch strategy yet; CI/branching rules must be bootstrapped in `PHASE-01`. |
| Application Source Code | None (`apps/`, `packages/`, `infrastructure/` do not exist) | Pure greenfield documentation-first stage; zero legacy code constraints. |
| Documentation Directory (`docs/`) | 18 Markdown files (~118 KB total) | High-level product intent and core guardrails are strong, but implementation depth is insufficient for deterministic coding. |

### Existing Files Audited

1. `docs/README.md` (155 lines)
2. `docs/01-PRODUCT-REQUIREMENTS.md` (267 lines)
3. `docs/02-MODULE-SPECIFICATIONS.md` (323 lines)
4. `docs/03-USER-JOURNEYS.md` (167 lines)
5. `docs/04-DATABASE-ERD.md` (413 lines)
6. `docs/05-PERMISSIONS-RBAC.md` (228 lines)
7. `docs/06-API-CONTRACTS.md` (367 lines)
8. `docs/07-UI-ROUTES-AND-SCREENS.md` (288 lines)
9. `docs/08-SYSTEM-ARCHITECTURE.md` (256 lines)
10. `docs/09-INTEGRATION-SPECIFICATIONS.md` (133 lines)
11. `docs/10-SECURITY-PRIVACY-COMPLIANCE.md` (143 lines)
12. `docs/11-DEVELOPMENT-ROADMAP.md` (130 lines)
13. `docs/12-TESTING-AND-ACCEPTANCE.md` (127 lines)
14. `docs/13-OPERATIONS-SOP.md` (134 lines)
15. `docs/14-PRODUCTION-RUNBOOK.md` (99 lines)
16. `docs/15-DECISIONS-AND-OPEN-QUESTIONS.md` (103 lines)
17. `docs/16-GLOSSARY.md` (70 lines)
18. `docs/PHASE-EXECUTION-CHECKLIST.md` (39 lines)

---

## 2. Strengths of Existing Baseline

- Clear product positioning: Bangladesh social-commerce sellers (Facebook/Instagram + Website Chat + WhatsApp Business) with dual surfaces (Operix staff workspace + seller client portal + platform admin).
- Sound foundational engineering principles: modular monolith + worker processes, PostgreSQL system of record, server-side total calculation, minor-unit BDT storage, idempotency, transactional outbox, explicit `UNKNOWN` external outcome states, and mandatory human approval for AI/financial actions.
- All 20 modules (`M01`–`M20`) are identified and scoped in `01-PRODUCT-REQUIREMENTS.md` and `02-MODULE-SPECIFICATIONS.md`.

---

## 3. Critical Contradictions, Errors & Gaps Found

### 3.1 Contradictions & Bugs Across Documents

| ID | Affected Docs | Issue Description | Required Remediation |
|---|---|---|---|
| `AUD-C01` | `04-DATABASE-ERD.md` vs `02-MODULE-SPECIFICATIONS.md` | `04-DATABASE-ERD.md` (L157) defines `TENANTS ||--o{ LEADS : owns`. However, `M01` CRM leads are **prospective sellers before tenant creation** owned by Operix itself, not by existing client tenants. Same misclassification risk affects `expenses`, `vendors`, `salary_records`, `campaigns`, `campaign_leads`, and `referrals`. | Partition all database tables explicitly into `TENANT_SCOPED`, `PLATFORM_INTERNAL`, `GLOBAL_REFERENCE`, and `SYSTEM_INFRA` ownership tiers. Make `leads.converted_tenant_id` a nullable FK to `tenants`. |
| `AUD-C02` | `06-API-CONTRACTS.md` vs `04-DATABASE-ERD.md` | `04-DATABASE-ERD.md` specifies integer minor units (`BDT poysha`, where `1 BDT = 100 poysha`), but `06-API-CONTRACTS.md` (L276) uses `"deliveryFeeMinor": 700` (= BDT 7.00 instead of BDT 70.00 = `7000` poysha). | Fix example to `7000` (BDT 70.00) and standardize `BDT 1.00 = 100 poysha` formatting/validation rules in `API-STANDARDS.md` and `DATABASE-DESIGN.md`. |
| `AUD-C03` | `01-PRODUCT-REQUIREMENTS.md` vs `05-PERMISSIONS-RBAC.md` vs `07-UI-ROUTES-AND-SCREENS.md` | Persona/Role mismatch: `01-PRD` defines 10 personas; `05-RBAC` defines 13 roles + 2 system identities (`SUPPORT_AGENT`, `CLIENT_MANAGER`, `CLIENT_FINANCE_VIEWER` added), yet the Role Matrix in `05-RBAC` Section 4 omits `SUPPORT_AGENT`, `CLIENT_MANAGER`, and `CLIENT_FINANCE_VIEWER`, and `07-UI-ROUTES` Section 5 omits `PLATFORM_ADMIN`, `SUPPORT_AGENT`, `CLIENT_MANAGER`, and `CLIENT_FINANCE_VIEWER`. | Standardize all 13 human roles + 2 system identities across PRD, RBAC matrix, API guards, and UI navigation tables. |
| `AUD-C04` | `04-DATABASE-ERD.md` vs `01-PRD` Rule #4 | `01-PRD` states *"Staff may work across clients only through explicit assignments and permissions"*, yet `04-DATABASE-ERD.md` has NO table assigning Operix employees/teams to client tenants (`staff_client_assignments` / `team_client_assignments` / `team_members` are missing). | Add `team_members`, `staff_client_assignments`, and `team_client_assignments` tables with effective window and scope rules. |
| `AUD-C05` | `07-UI-ROUTES-AND-SCREENS.md` | Duplicate route `/app/crm/pipeline` and `/app/marketing/sales-pipeline`. Missing routes for `/app/operations/customers`, `/app/operations/customers/[id]`, `/portal/orders/new`, `/portal/returns/[id]`, `/portal/tickets/[id]`, `/portal/notifications`, `/platform/plans`, `/platform/audit-logs`, `/invite/accept`, `/verify-email`. | Deduplicate routes and publish complete canonical route/screen catalogue (`UI-001`..`UI-086`). |
| `AUD-C06` | `06-API-CONTRACTS.md` | `/tenants` and `/clients` overlap without clear domain boundary; endpoints lack HTTP method summaries, request/response schemas, query parameters, pagination type (`cursor` vs `offset`), error codes per endpoint, rate limits, and permission keys. | Clarify `/tenants` (platform tenant isolation lifecycle) vs `/clients` (commercial profile/onboarding/account view) or unify cleanly, and define full contract table (`API-001`..`API-154`). |

### 3.2 Incomplete Specifications

| ID | Area | Gap Found |
|---|---|---|
| `AUD-G01` | Module Specifications (`02-MODULE-SPECIFICATIONS.md`) | Each of the 20 modules has only ~10–15 lines (purpose, bulleted features, single-line states, 4–5 acceptance bullets). Missing: requirement IDs, actors/permissions matrix, user stories, step-by-step workflows, DTOs, state transition matrices, validation rules, UI states, notifications, BullMQ jobs, security/audit specifics, test cases, dependencies, and DoD. |
| `AUD-G02` | Database Schema (`04-DATABASE-ERD.md`) | Lists ~83 entity names in Section 2, but defines columns/types for only **12 tables**. Missing ~71 table definitions AND missing essential operational/infra tables (`idempotency_keys`, `outbox_events`, `refresh_tokens`, `user_invitations`, `client_profiles`, `client_onboarding_checklists`, `client_onboarding_items`, `client_approvals`, `product_categories`, `product_images`, `return_evidences`, `tenant_holidays`, `ai_prompt_logs`, `report_exports`, `chat_widget_configs`, `chat_widget_visitors`, `courier_pickup_stores`, `staff_client_assignments`, `team_members`, `team_client_assignments`). |
| `AUD-G03` | Architecture & Stack (`08-SYSTEM-ARCHITECTURE.md`) | Stack choices are unversioned and unverified against 2026 LTS compatibility (e.g., Next.js 14 EOL vs Next.js 16; NestJS 12 ESM & Standard Schema; TypeORM 1.x vs Drizzle ORM for PostgreSQL RLS and single-Zod validation; BullMQ v6; Tailwind v4 + React 19 shadcn/ui). Missing Singapore hosting/latency analysis and Cloudflare R2 egress economics. |
| `AUD-G04` | Backend Blueprint | Missing `BACKEND-ARCHITECTURE.md`: no module dependency graph, NestJS folder anatomy, guard/interceptor execution pipeline, RLS transaction wrapper pattern, WebSocket room auth/Redis adapter scaling, BullMQ queue schemas/DLQ recovery, or graceful shutdown contract. |
| `AUD-G05` | Frontend Blueprint | Missing `FRONTEND-ARCHITECTURE.md`, `SCREEN-SPECIFICATIONS.md`, and design system tokens (color, typography, spacing, shadows, shadcn/ui conventions, Next.js RSC vs Client Component boundaries, RTK Query cache invalidation tags, URL filter state, `bn`/`en` i18n rules). |
| `AUD-G06` | Third-Party Integrations (`09-INTEGRATION-SPECIFICATIONS.md`) | High-level bullet lists only; missing official provider portals, Graph API v26.0 requirements, `X-Hub-Signature-256` raw-body HMAC details, 24h messaging window & `HUMAN_AGENT` tag review rules, WhatsApp Embedded Signup & template categories, BD courier specifics (Pathao OAuth2 vs Steadfast `Api-Key`/`Secret-Key` vs RedX `pickup_store_id` vs Paperfly WINGS PDF), Bangladesh payment gateways (SSLCommerz/bKash/Nagad), BTRC A2P SMS masking/non-masking & PDPA 2026 rules, and explicit integration status tracker. |
| `AUD-G07` | Security & Compliance (`10-SECURITY-PRIVACY-COMPLIANCE.md`) | Missing concrete OWASP Top 10 controls, 8-vector threat model, Argon2id/TOTP/CSRF/cookie parameters, magic-byte file validation, PostgreSQL RLS vs app-layer defense-in-depth, and specific Bangladesh legal verification items (PDPA 2026 Act No. 63, BTRC A2P, VAT/tax invoicing). |
| `AUD-G08` | Testing & Traceability (`12-TESTING-AND-ACCEPTANCE.md`) | No structured test case IDs (`TEST-xxx`), no concrete non-functional targets/load test plans, and no Requirements Traceability Matrix (`REQ -> MOD -> API -> UI -> DB -> TEST -> PHASE`). |
| `AUD-G09` | Phase Execution Docs (`11-DEVELOPMENT-ROADMAP.md`) | Contains only 7 high-level milestones (Phase 0–6) in 130 lines. No `docs/phases/` folder and no phase-level backend, frontend, database, integration, testing, file-level, acceptance, DoD, or handoff guides. |
| `AUD-G10` | Missing Engineering Governance Docs | Missing `ENGINEERING-STANDARDS.md`, `CODING-CONVENTIONS.md`, `API-STANDARDS.md`, `DATABASE-DESIGN.md`, `SECURITY-CHECKLIST.md`, `INTEGRATION-TRACKER.md`, `TEST-STRATEGY.md`, `REQUIREMENT-TRACEABILITY.md`, `ENVIRONMENT-AND-DEPLOYMENT.md`, `RELEASE-CHECKLIST.md`, `PHASE-EXECUTION-GUIDE.md`, `KNOWN-LIMITATIONS.md`. |

### 3.3 Duplication & Outdated References

- `02-MODULE-SPECIFICATIONS.md` and `01-PRODUCT-REQUIREMENTS.md` duplicate the module list without unified stable IDs (`MOD-001`..`MOD-020`).
- `06-API-CONTRACTS.md` and `08-SYSTEM-ARCHITECTURE.md` both list WebSocket event names independently (currently matching, but risk drifting without a single canonical contract document).
- `11-DEVELOPMENT-ROADMAP.md` uses a 7-phase numbering (`0`–`6`) incompatible with granular vertical execution (`PHASE-00`..`PHASE-23`), requiring explicit reconciliation.

---

## 4. Open Decisions & External Blockers Summary

1. **Product Owner Confirmations Required (safe defaults documented in `15-DECISIONS-AND-OPEN-QUESTIONS.md`):**
   - Exact initial seller niche & service hours (default: Dhaka fashion/cosmetics/lifestyle, 10:00–22:00 BST Sat–Thu + Fri shift coverage).
   - Commercial package pricing, quotas, and overage rules (illustrative seeds only; unvalidated).
   - Client portal conversation visibility & refund self-approval scope (default: client-scoped read-only conversations excluding internal notes; client owner approval required above configurable threshold).
   - Dedicated vs shared operations executives (default: pooled multi-client assignment via explicit `staff_client_assignments`).
   - Telephony integration vs manual call logging (default: manual call logging in v1; telephony adapter interface ready for v1.1).
   - Retention period for messages/attachments (default: configurable 24 months active + 7 years immutable financial/audit records subject to legal review).
2. **External Dependencies Requiring Credentials / Approvals / Commercial Agreements:**
   - **Meta App Review & Business Verification:** Required for `pages_messaging`, `instagram_manage_messages`, `HUMAN_AGENT` tag, and WhatsApp Business Embedded Signup (`ACTIVE` live mode blocked until approved).
   - **WhatsApp Business Platform:** WABA onboarding, phone registration, and template approval.
   - **Bangladesh Couriers (Pathao / Steadfast / RedX / Paperfly):** Merchant accounts, API credentials, and webhook activation; manual fallback mandatory until verified.
   - **Bangladesh Payment Gateway (SSLCommerz / bKash / Nagad):** Merchant KYC, trade license, bank settlement, and IP whitelisting for Operix SaaS billing.
   - **BTRC A2P SMS Aggregator:** Trade license + Sender ID masking registration + PDPA 2026 opt-in compliance before SMS alerts go live.
   - **Legal Counsel Review:** Bangladesh Personal Data Protection Act, 2026 (Act No. 63 of 2026), VAT/tax invoice rules, and client DPA terms.

---

## 5. Remediation Plan Executed in This Documentation Upgrade

1. Preserve all valuable baseline decisions (`ADR-001`–`ADR-010`) and expand with `ADR-011`–`ADR-020` reflecting verified 2026 stack compatibility (Next.js 16, NestJS 12, Drizzle ORM + PostgreSQL 18 RLS, BullMQ v6, Cloudflare R2, Singapore deployment).
2. Assign canonical stable IDs across every artifact (`REQ-001`..`REQ-120`, `MOD-001`..`MOD-020`, `DB-001`..`DB-124`, `PERM-001`..`PERM-105`, `API-001`..`API-154`, `UI-001`..`UI-086`, `TEST-001`..`TEST-140`, `PHASE-00`..`PHASE-23`).
3. Author complete 28-section specifications for all 20 modules under `docs/modules/`.
4. Author complete physical `DATABASE-DESIGN.md`, `BACKEND-ARCHITECTURE.md`, `API-STANDARDS.md`, `API-CATALOGUE.md`, `FRONTEND-ARCHITECTURE.md`, `SCREEN-SPECIFICATIONS.md`, `INTEGRATION-TRACKER.md`, `SECURITY-CHECKLIST.md`, `TEST-STRATEGY.md`, `REQUIREMENT-TRACEABILITY.md`, `ENGINEERING-STANDARDS.md`, `CODING-CONVENTIONS.md`, `ENVIRONMENT-AND-DEPLOYMENT.md`, `RELEASE-CHECKLIST.md`, `PHASE-EXECUTION-GUIDE.md`, and `KNOWN-LIMITATIONS.md`.
5. Author all 24 phase execution blueprints (`docs/phases/PHASE-00` through `PHASE-23`), each with sections A–K.
6. Update existing baseline documents (`01`–`16`, `README.md`, `PHASE-EXECUTION-CHECKLIST.md`) and run a cross-document consistency audit.
