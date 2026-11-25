# 15 — Architecture Decisions & Open Questions

**Status:** Baseline Approved (`ADR-001`–`ADR-010`) + Technical Stack & Governance Extensions (`ADR-011`–`ADR-020`)  
**Last Reviewed:** 2026-11-25

---

## 1. Approved Architecture Decision Records (ADRs)

### `ADR-001` — Bangladesh Social-Commerce Initial Target Market
- **Status:** Accepted (Baseline)
- **Decision:** Target Bangladesh-based Facebook and Instagram online sellers (fashion, lifestyle, cosmetics, home/kitchen) handling recurring daily COD orders.
- **Alternatives Considered:** Multi-country regional launch at v1; marketplace-first sellers (Daraz/Chaldal).
- **Trade-offs:** Tighter initial workflows (`Asia/Dhaka` timezone, `BDT` poysha minor units, `bn`/`en` UI, COD phone verification, local courier workflows) at the expense of deferring multi-currency and international tax compliance to post-v1 extensions.
- **Reversibility:** High — `currency`, `timezone`, and `locale` are stored per tenant (`tenants` table).

### `ADR-002` — Four Initial Messaging Channels in Scope
- **Status:** Accepted (Baseline)
- **Decision:** Support Facebook Messenger, Instagram Messaging, Website Live Chat, and WhatsApp Business Platform (Cloud API).
- **Alternatives Considered:** Messenger-only MVP; adding TikTok/Telegram/email inbox at launch.
- **Trade-offs:** Higher Meta App Review / WhatsApp onboarding effort, mitigated by implementing behind a unified `MessagingProvider` adapter contract (`MOD-003`) and rolling out Website Live Chat immediately without external app review bottlenecks.

### `ADR-003` — All 20 Modules Committed in Product Scope
- **Status:** Accepted (Baseline)
- **Decision:** Retain all 20 approved modules (`MOD-001`–`MOD-020`) in scope, delivered sequentially across dependency-ordered vertical phases (`PHASE-00`–`PHASE-23`).
- **Rationale:** Ensures Operix can both deliver client operations (`MOD-003`–`MOD-011`) and run internal workforce, QA, CRM, billing, security, and platform governance (`MOD-001`, `MOD-002`, `MOD-009`, `MOD-010`, `MOD-012`–`MOD-020`) without shadow spreadsheets.

### `ADR-004` — Modular Monolith + Independent Worker Processes
- **Status:** Accepted (Baseline)
- **Decision:** Deploy one NestJS API application (`apps/api`) and dedicated BullMQ worker/scheduler processes (`apps/worker`) sharing domain packages (`packages/contracts`), avoiding microservices.
- **Alternatives Considered:** Microservices per domain (Inbox service, Order service, Billing service); single-process API with in-process cron.
- **Trade-offs:** Lower deployment complexity, ACID transactions across orders/inventory/audit/outbox, and zero inter-service RPC latency; requires strict TypeScript module boundary enforcement (`ESLint` import rules) to avoid spaghetti coupling.

### `ADR-005` — PostgreSQL 18 as Sole System of Record
- **Status:** Accepted (Baseline)
- **Decision:** Use PostgreSQL 18 for all business, relational, financial, and audit data; treat Redis as volatile cache, queue broker, and Socket.IO pub/sub transport only.
- **Rationale:** Guarantees transactional integrity for orders, stock adjustments, invoices, payments, idempotency keys, and transactional outbox rows.

### `ADR-006` — Redis / Valkey + BullMQ v6 for Asynchronous Jobs
- **Status:** Accepted (Baseline)
- **Decision:** Use BullMQ v6 on managed Redis/Valkey for webhook ingestion, outbound message dispatch, courier booking/tracking, billing schedules, exports, notifications, and workflow runs.
- **Rationale:** Mature retries, exponential backoff, rate limiters, delayed callback jobs, and inspectable dead-letter states.

### `ADR-007` — Multi-Tenant RBAC + Resource Scopes + PostgreSQL RLS
- **Status:** Accepted (Baseline, Enhanced)
- **Decision:** Enforce authorization through authenticated tenant membership + RBAC permission keys (`PERM-xxx`) + resource scopes (`GLOBAL`, `TENANT`, `TEAM`, `ASSIGNED`, `OWN`) + PostgreSQL Row-Level Security (`SET LOCAL app.current_tenant_id`) as defense-in-depth.
- **Rationale:** Even if an application query accidentally omits a `WHERE tenant_id = ...` clause, PostgreSQL RLS rejects cross-tenant reads/writes on tenant-scoped tables.

### `ADR-008` — Official Provider APIs Only
- **Status:** Accepted (Baseline)
- **Decision:** Integrate only via official Meta Graph API, WhatsApp Cloud API, official merchant courier/payment APIs, and registered BTRC A2P SMS aggregators. Never scrape or store seller social passwords.
- **Rationale:** Prevents account bans, credential liability, and brittle UI scrapers; manual fallback workflows remain mandatory when provider approval/API access is pending.

### `ADR-009` — Mandatory Human-in-the-Loop for AI & Sensitive Financial Actions
- **Status:** Accepted (Baseline)
- **Decision:** AI features (`MOD-016`) generate suggestions, classifications, and summaries only; human review/approval is mandatory before sending AI-drafted outbound messages or executing refunds, high-value cancellations, or invoice adjustments.
- **Rationale:** Eliminates hallucinated pricing/discount commitments and unauthorized financial loss.

### `ADR-010` — Idempotency & Reconciliation for External Side Effects
- **Status:** Accepted (Baseline)
- **Decision:** Every mutating command that triggers external side effects (order create, outbound message, courier booking, payment reconciliation, refund execution) uses `Idempotency-Key` persistence + transactional outbox + explicit `UNKNOWN` state requiring reconciliation before retry.

### `ADR-011` — Drizzle ORM (`drizzle-orm` + `drizzle-kit`) over TypeORM 1.x / Prisma
- **Status:** Recommended Replacement for Existing Preference (`TypeORM`) — Pending Final Sign-off (Safe Default: Adopt Drizzle)
- **Context:** Original `08-SYSTEM-ARCHITECTURE.md` listed TypeORM as a preference while also warning *"Avoid adding duplicate validation systems"*. NestJS 12 (2026) ships ESM-first with Standard Schema / Zod validation, and TypeORM 1.0 introduced breaking `Connection` -> `DataSource` changes requiring `@nestjs/typeorm` v12+ and clunky `QueryRunner` ceremony for per-transaction PostgreSQL RLS (`SET LOCAL`). Using TypeORM + `class-validator` alongside frontend Zod creates two competing validation layers.
- **Decision:** Adopt **Drizzle ORM** (`drizzle-orm`, `drizzle-kit`, `pg`) + **`nestjs-zod`** / Standard Schema pipes with **`packages/contracts`** Zod schemas as the single validation source of truth.
- **Alternatives Considered:**
  1. *TypeORM 1.x + `class-validator`*: Matches initial preference text, familiar Active Record/Data Mapper decorators, but duplicates Zod validation, fights ESM, and requires manual `QueryRunner` wrappers for RLS.
  2. *Prisma ORM*: Strong DX and declarative migrations, but heavier binary/WASM footprint and less ergonomic native PostgreSQL `pgPolicy` / `SET LOCAL` transaction hooks.
- **Reversibility:** Medium before `PHASE-02` code starts; high effort after `PHASE-04`. (Note: If Owner explicitly mandates TypeORM 1.x, `TenantDbService` must enforce `DataSource.transaction(async manager => manager.query("SELECT set_config(...)"))` on every repository method.)

### `ADR-012` — Next.js 16 (App Router, React 19) + Tailwind CSS v4 + shadcn/ui + RTK Query
- **Status:** Accepted (2026 LTS Alignment)
- **Decision:** Standardize frontend on Next.js 16.x (Next.js 14 is EOL; Next.js 15 is Maintenance LTS), React 19, Tailwind CSS v4 (`@theme` CSS-first tokens), shadcn/ui (React 19 `data-slot` without `forwardRef`), Redux Toolkit v2 + RTK Query (per-store SSR runtime), React Hook Form + `@hookform/resolvers/zod`, and `next-intl` (`bn`/`en`).
- **Rule:** Server data lives in RTK Query caches or RSC props; Redux slices are restricted strictly to ephemeral UI state (active tenant context, inbox filters, layout state).

### `ADR-013` — NestJS 12 Modular Monolith + Socket.IO Redis Adapter
- **Status:** Accepted
- **Decision:** Use NestJS 12 on Node.js 22 LTS (`>=22.12`) with Socket.IO WebSocket gateway backed by `@socket.io/redis-adapter`.
- **Rationale:** Resolves `15-DECISIONS` open question on multi-instance WebSocket scaling cleanly without adding a separate realtime microservice.

### `ADR-014` — Explicit Table Ownership Tiers (`TENANT_SCOPED`, `PLATFORM_INTERNAL`, `GLOBAL_REFERENCE`, `SYSTEM_INFRA`)
- **Status:** Accepted (Fixes Audit Bug `AUD-C01`)
- **Decision:** Classify every PostgreSQL table explicitly. CRM leads, proposals, Operix expenses, payroll, campaigns, and referrals are `PLATFORM_INTERNAL` (Operix's own business), whereas inbox, customers, orders, shipments, products, returns, QA, and client tickets are `TENANT_SCOPED` protected by `tenant_id` + RLS.

### `ADR-015` — Singapore Region Hosting (`asia-southeast1` / `sin1`) + Cloudflare R2
- **Status:** Accepted
- **Decision:** Deploy Frontend on Vercel (Edge CDN with South/SE Asia PoPs) and Backend API + Workers + Managed PostgreSQL 18 + Managed Redis on Render or Railway in **Singapore (`asia-southeast1` / `sin1`)**, with **Cloudflare R2** for S3-compatible object storage.
- **Rationale:** Dhaka-to-Singapore RTT is ~45–75 ms vs 160–220 ms to US/EU, and Cloudflare R2 charges **$0 egress** (vs AWS S3 `$0.09/GB`) for inbox media, product photos, and PDF exports.

### `ADR-016` — Dual-Layer Encryption & Searchable Blind Index for Customer PII
- **Status:** Accepted
- **Decision:** Encrypt sensitive customer contact fields (`primary_phone_encrypted`, `email_encrypted`) at application layer with AES-256-GCM (envelope/versioned key) and compute keyed HMAC-SHA256 `phone_search_hash` (normalized `+8801XXXXXXXXX`) for exact duplicate detection without storing plaintext indexes.

### `ADR-017` — Staff-to-Client Explicit Assignment Model (`staff_client_assignments`)
- **Status:** Accepted (Fixes Audit Gap `AUD-C04`)
- **Decision:** Separate `tenant_members` (client seller users belonging to a tenant) from `staff_client_assignments` / `team_client_assignments` (managed Operix staff explicitly assigned to serve one or more client tenants with effective dates).
- **Rationale:** Guarantees an Operations Executive serving Tenant A cannot query Tenant B merely by switching headers.

### `ADR-018` — Unified Testing Toolchain: Vitest + Playwright
- **Status:** Accepted
- **Decision:** Use **Vitest** across `apps/api`, `apps/worker`, `apps/web`, and `packages/*` for unit/integration/contract tests, plus **Playwright** for browser E2E, and **k6** for load tests.
- **Rationale:** Eliminates Jest-vs-Vitest duplication and matches NestJS 12 + Next.js 16 ESM tooling.

### `ADR-019` — Bangladesh Payment Gateway Abstraction (SSLCommerz Primary + Direct MFS Adapters)
- **Status:** Accepted
- **Decision:** Implement a `PaymentGatewayProvider` adapter interface for Operix subscription invoicing (`MOD-013`), prioritizing **SSLCommerz** (aggregating bKash, Nagad, Rocket, and cards via hosted checkout + IPN + server-to-server Order Validation API) alongside optional direct **bKash Tokenized Checkout** and **Nagad Merchant API** adapters plus manual bank/MFS proof reconciliation.

### `ADR-020` — Website Live Chat (`apps/widget`) Ephemeral Visitor JWT + Origin Allowlist
- **Status:** Accepted
- **Decision:** Authenticate embeddable website chat visitors using a public tenant `widget_key` paired with a server-issued visitor session JWT scoped strictly to `(tenant_id, visitor_id, conversation_id)`, enforcing per-tenant `allowed_origins` CORS and Redis sliding-window rate limits.

---

## 2. Decisions Requiring Product Owner Confirmation (With Safe Reversible Defaults)

> [!NOTE]
> None of these open business/commercial decisions block engineering execution of `PHASE-00`–`PHASE-08`. Safe defaults are implemented via tenant/platform configuration tables so final numbers can be updated without code changes.

| ID | Category | Open Question | Why It Matters | Recommended Safe Default (Implemented Now) | Owner Confirmation Needed By |
|---|---|---|---|---|---|
| `DEC-B01` | Business | Initial primary seller niche | Shapes seed SOP templates, sample catalog attributes, and QA checklists | Fashion, lifestyle, and cosmetics social-commerce sellers in Dhaka/nationwide | Before `PHASE-09` pilot onboarding |
| `DEC-B02` | Business | Service operating hours & Friday/holiday coverage | Drives SLA pause calculations (`MOD-010`) and shift scheduling (`MOD-009`) | Sat–Thu `10:00–22:00` `Asia/Dhaka`, configurable per tenant + BD public holidays | Before `PHASE-14` SLA activation |
| `DEC-B03` | Commercial | Final package pricing, monthly order quotas & overage fees | Controls billing rules and quota warnings (`MOD-002`, `MOD-013`) | Seed illustrative plans only (BDT 9,500 / 14,500 / 22,000) editable in `plans` table | Before `PHASE-16` live billing |
| `DEC-B04` | Product | Client Portal visibility into full conversation threads vs summaries | Controls `PORTAL` inbox access and PII masking (`MOD-011`) | Client Owner/Manager sees tenant conversations read-only (excluding `internal_notes`); toggleable via `tenant_settings` | Before `PHASE-17` client portal launch |
| `DEC-B05` | Product | Client self-service refund/cancellation approval threshold | Determines maker-checker routing (`MOD-004`, `MOD-007`) | Client approval required for all refunds and high-value cancellations above tenant-configured BDT threshold | Before `PHASE-11` returns workflow |
| `DEC-B06` | Operations | Shared pooled executives vs dedicated client executives | Affects inbox routing and workforce utilization KPIs (`MOD-009`) | Pooled multi-client assignment via `staff_client_assignments` (supports dedicated 1:1 assignment as special case) | Before `PHASE-13` workforce launch |
| `DEC-B07` | Product | Manual COD call logging vs cloud telephony / VoIP integration | Governs `MOD-005` scope and BTRC/consent obligations | Manual call outcome logging in v1 (`recording_enabled = false` default); telephony adapter interface deferred to v1.1 | Before `PHASE-10` |
| `DEC-B08` | Legal/Privacy | Data retention period for messages, attachments, and call logs under Bangladesh PDPA 2026 | Drives scheduled purge/anonymization jobs and DPA clauses | Configurable per tenant (`24 months` active messages/attachments default; `7 years` immutable financial/audit records) — **requires BD legal review** | Before `PHASE-20` / Production Launch |
| `DEC-I01` | Integrations | Which Meta Business Manager owns the Meta App & App Review submission | Blocks live Messenger, Instagram, and WhatsApp public access (`MOD-003`) | Operix corporate Meta Business Manager owns Tech Provider App; verified before `PHASE-07` live mode | Before `PHASE-07` external testing |
| `DEC-I02` | Integrations | Primary launch courier partner for Pilot Client #1 | Determines which adapter gets live credentials first (`MOD-006`) | Build adapter contract + **Steadfast** & **Pathao** first; manual courier fallback always active | Before `PHASE-11` pilot testing |
| `DEC-I03` | Integrations | Primary Operix SaaS billing gateway | Determines merchant onboarding & KYC (`MOD-013`) | **SSLCommerz** (covers cards + bKash + Nagad + Rocket) + manual MFS/bank transfer verification | Before `PHASE-16` live billing |
| `DEC-I04` | Integrations | Email & BTRC-approved A2P SMS provider & Sender ID | Required for transactional SMS alerts (`MOD-015`) | Email via Postmark/SES/Resend immediately; SMS disabled behind feature flag until BTRC Sender ID registration completes | Before `PHASE-19` SMS activation |
| `DEC-I05` | Integrations | AI LLM provider and tenant data-sharing policy | Governs `MOD-016` suggested replies & PII redaction | Provider-agnostic `AiProvider` adapter; tenant opt-in `false` by default; strip phone/address PII before prompt dispatch | Before `PHASE-12` AI activation |

---

## 3. Unvalidated Commercial & Operational Assumptions

Do **not** treat these illustrative placeholders as verified market commitments:
- Package prices (BDT 9,500 / 14,500 / 22,000) and order caps (150 / 300 / 500).
- Executive capacity per shift (e.g., conversations/hour or orders/day) — must be calibrated during `PHASE-23` pilot telemetry.
- Courier API SLA uptime, webhook reliability, and COD settlement cycles (varies by merchant tier with Pathao/Steadfast/RedX/Paperfly).
- Meta App Review approval timelines (typically 1–4+ weeks depending on Business Verification and screencast completeness).

---

## 4. ADR Change Control Protocol

When any approved decision changes:
1. Update or append an `ADR-xxx` entry in this document with date, owner, alternatives, and migration impact.
2. Update affected specs (`DATABASE-DESIGN.md`, `API-CATALOGUE.md`, `SCREEN-SPECIFICATIONS.md`, `MOD-xxx`, `PHASE-xx`).
3. Update `REQUIREMENT-TRACEABILITY.md` and `TEST-STRATEGY.md` if requirements or acceptance gates shift.
4. Record breaking schema/API migration steps before merging implementation changes.
