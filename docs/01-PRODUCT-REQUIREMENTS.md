# 01 — Product Requirements Document (PRD)

**Product:** Operix BD  
**Document Status:** Baseline v2.0 (Requirement-Indexed & Audited)  
**Primary Market:** Bangladesh-based Facebook, Instagram, WhatsApp & Website online sellers  
**Primary Users:** Operix internal operations/management teams and client seller teams

---

## 1. Product Summary

Operix BD is a multi-tenant managed e-commerce operations and customer support platform. Operix sells managed operational services to online sellers and operates this platform to manage customer conversations, lead/sales CRM, order entry, COD verification, courier coordination, returns/refunds, staff workforce, QA/SLA, analytics, and subscription billing.

It provides two core experiences plus platform operations:
1. **Operix Staff Workspace (`/app`)**: Unified multi-client operations workspace for executives, team leads, managers, QA reviewers, sales, finance, and support teams.
2. **Client Portal (`/portal`)**: Strictly tenant-scoped self-service portal where seller owners and authorized client staff inspect performance, approve sensitive actions, manage catalogs/channels/settings, and raise support tickets.
3. **Platform Administration (`/platform`)**: Super-admin governance console for tenants, global configuration, webhook/queue recovery, feature flags, and system health.

---

## 2. Problem Statement & Vision

Small and growing Bangladeshi social-commerce sellers receive high daily inquiry volume across Messenger, Instagram, WhatsApp, and web chat while managing COD confirmation, courier booking, returns, and stock manually across fragmented tools. Work slows down, errors multiply, and business owners spend hours micromanaging individual staff instead of scaling their brand.

**Vision:** Make reliable, auditable, SLA-backed e-commerce operations accessible to Bangladeshi online sellers without requiring each seller to build and manage an internal operations department from scratch.

---

## 3. Explicit Non-Goals / Boundaries

Initial v1 release is explicitly **NOT**:
- A public e-commerce storefront builder or multi-vendor marketplace.
- A statutory double-entry general ledger / tax-filing ERP system.
- A multi-bin barcode warehouse management system (WMS).
- A Meta/Google ad-buying or campaign bidding optimization tool.
- An autonomous AI system permitted to send unreviewed sensitive commitments, approve refunds, cancel orders, or alter pricing without human approval.
- A cloud telephony / VoIP call-center dialer in v1 (call attempts are manually logged with optional telephony adapter hook for v1.1).

---

## 4. Target Customer Profile

- **Primary:** Bangladesh-based Facebook and Instagram commerce sellers (fashion, lifestyle, cosmetics, electronics accessories, home/kitchen) processing recurring daily COD and MFS-prepaid orders.
- **Secondary:** Growing D2C websites needing unified customer support, COD verification, and courier tracking coordination.
- **Qualification Criteria:** Recurring daily message/order volume, willingness to authorize official social channels (never sharing passwords), accurate catalog/pricing/policy data, and commercial subscription alignment.

---

## 5. Canonical Personas & System Identities (13 Human Roles + 2 System Identities)

| Role Code | Persona | Scope | Core Responsibilities |
|---|---|---|---|
| `PLATFORM_OWNER` | Platform Owner | `GLOBAL` | Owns Operix business, profitability, policies, full override & governance |
| `PLATFORM_ADMIN` | Platform Administrator | `GLOBAL` | Platform configuration, tenant lifecycle, integrations, webhook/job recovery |
| `OPERATIONS_MANAGER` | Operations Manager | `GLOBAL` / Assigned Tenants | Daily service delivery, staffing, SLA compliance, client escalations |
| `TEAM_LEAD` | Team Lead | `TEAM` / Assigned Tenants | Workload balancing, shift handover, exception approvals, staff coaching |
| `OPERATIONS_EXECUTIVE` | Operations Executive | `ASSIGNED` | Handles assigned inbox threads, order entry, COD calls, courier/return tasks |
| `QA_REVIEWER` | QA Reviewer | `TENANT` (Read-only source) | Evaluates conversations/orders/calls against versioned checklists; issues rework |
| `FINANCE_MANAGER` | Finance Manager | `GLOBAL` (Platform Finance) | Operix invoices, subscription payments, expenses, payroll records, client contribution |
| `SALES_AGENT` | Sales Agent | `ASSIGNED` / `OWN` (CRM) | Prospecting, lead pipeline, demos, proposals, referral tracking, renewal outreach |
| `SUPPORT_AGENT` | Support Agent | `ASSIGNED` / `TENANT` | Handles client support service tickets (`MOD-019`) and onboarding follow-ups |
| `CLIENT_OWNER` | Client Owner | `TENANT` | Owns seller tenant, connects channels, manages client team, approves sensitive actions |
| `CLIENT_MANAGER` | Client Manager | `TENANT` | Manages daily client-side catalog, orders, reports, and permitted approvals |
| `CLIENT_STAFF` | Client Staff | `ASSIGNED` / `OWN` (`TENANT`) | Performs strictly granted operational tasks inside seller tenant |
| `CLIENT_FINANCE_VIEWER` | Client Finance Viewer | `TENANT` (Read-only Finance) | Views seller subscription, usage, invoices, payment history, and courier settlements |
| `SYSTEM_WORKER` | Background Worker | Internal | Executes scheduled/async BullMQ jobs under validated tenant context |
| `INTEGRATION_SERVICE` | Integration Adapter | Internal | Verifies webhooks and synchronizes normalized external provider events |

---

## 6. Product-Wide Invariants & Business Rules

1. Every seller business is an isolated **tenant** (`tenants`).
2. Tenant ownership is resolved strictly from authenticated membership/assignment or verified channel connection — never from caller-supplied request body fields.
3. Operix staff access client tenants solely via explicit `staff_client_assignments` or `team_client_assignments`.
4. All monetary values use integer minor units (`BDT poysha`, `100 poysha = 1.00 BDT`) with server-side calculation; seller merchandise/COD funds are strictly segregated from Operix SaaS service revenue.
5. High-risk actions (refund execution, high-value cancellation, post-dispatch courier cancel, invoice adjustments, data export/deletion, enabling AI auto-send) enforce explicit RBAC permissions and maker-checker / client approval policies.
6. External side effects (order creation, courier booking, outbound messages, payment reconciliation) enforce idempotency and treat provider timeouts as `UNKNOWN` until reconciled.
7. Every material state transition records immutable history and redacted `audit_logs`.
8. AI outputs remain **advisory suggestions** until human approval/send (`ADR-009`).
9. Storage of timestamps is UTC (`TIMESTAMPTZ`), displayed in tenant timezone (`Asia/Dhaka` default).
10. Subscription quotas and feature entitlements are enforced server-side (`MOD-002`).

---

## 7. Complete Requirements Catalogue (`REQ-001` – `REQ-120`)

Every approved module (`MOD-001`–`MOD-020`) maps to 6 canonical requirements traced end-to-end in [REQUIREMENT-TRACEABILITY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/REQUIREMENT-TRACEABILITY.md).

### `MOD-001` — Client CRM & Sales Pipeline (`REQ-001`–`REQ-006`)
- **`REQ-001`**: Manage seller prospect leads across 8 pipeline stages (`NEW` to `WON`/`LOST`) with audit logging.
- **`REQ-002`**: Normalize BD phone numbers (`+8801XXXXXXXXX`) and social page handles to warn on duplicate leads without silent merging.
- **`REQ-003`**: Enforce sales-agent visibility scope (`OWN`/`ASSIGNED`/`TEAM`) for leads and activities.
- **`REQ-004`**: Log structured sales activities (calls, meetings, follow-up reminders) and lost/competitor reasons.
- **`REQ-005`**: Create and track versioned commercial proposals and signed contract references.
- **`REQ-006`**: Transactional, idempotent conversion of `WON` lead into an active `tenant` + `client_profile` preserving complete lead history.

### `MOD-002` — Client Onboarding & Subscription (`REQ-007`–`REQ-012`)
- **`REQ-007`**: Maintain tenant profile, escalation contacts, service policies, business hours, and timezone/locale settings.
- **`REQ-008`**: Enforce dynamic onboarding checklist preventing service activation (`ACTIVE`) until mandatory items (agreement, channels, catalog, courier/policies) pass.
- **`REQ-009`**: Record versioned service agreements with explicit actor/timestamp acceptance metadata.
- **`REQ-010`**: Manage configurable subscription plans, feature entitlements, quotas, and lifecycle (`DRAFT` through `ACTIVE`, `GRACE`, `SUSPENDED`, `CANCELLED`).
- **`REQ-011`**: Record append-only usage metering events (orders, conversations, verification calls) and trigger threshold alerts.
- **`REQ-012`**: Enforce server-side plan entitlements and quotas cleanly without modifying historical invoices on plan changes.

### `MOD-003` — Unified Inbox & Omnichannel Messaging (`REQ-013`–`REQ-018`)
- **`REQ-013`**: Unify customer conversations across Facebook Messenger, Instagram Messaging, Website Live Chat, and WhatsApp Cloud API in one 3-panel inbox.
- **`REQ-014`**: Verify webhook signatures (`X-Hub-Signature-256`), deduplicate external event IDs, and resolve tenant securely via `channel_connections`.
- **`REQ-015`**: Persist outbound messages before BullMQ dispatch and display distinct lifecycle states (`QUEUED`, `SENDING`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `UNKNOWN`).
- **`REQ-016`**: Enforce provider-specific messaging rules (Meta 24h window, `HUMAN_AGENT` tag eligibility, WhatsApp template requirement outside 24h).
- **`REQ-017`**: Maintain strict separation between customer-facing messages and `internal_notes` (never exposed to customers or unauthorized portal views).
- **`REQ-018`**: Support embeddable Website Live Chat (`apps/widget`) with public tenant key, origin allowlist, ephemeral visitor JWT, and attachment safety checks.

### `MOD-004` — Order Management (`REQ-019`–`REQ-024`)
- **`REQ-019`**: Create orders manually, via CSV import adapter, or directly from an inbox conversation (`source_conversation_id`) with tenant-scoped sequential order numbers.
- **`REQ-020`**: Calculate all line totals, discounts, delivery fees, and COD totals strictly server-side in integer BDT poysha minor units.
- **`REQ-021`**: Preserve immutable product name, SKU, unit price, and shipping address snapshots on `order_items` and `orders`.
- **`REQ-022`**: Enforce explicit order state machine transitions (`DRAFT` -> `PENDING_VERIFICATION` -> `CONFIRMED` -> `READY_TO_SHIP` -> `COURIER_BOOKED` -> `IN_TRANSIT` -> `DELIVERED`/`FAILED_DELIVERY`/`RETURN_REQUESTED`/`RETURNED`/`CANCELLED`/`ON_HOLD`).
- **`REQ-023`**: Prevent duplicate orders via `Idempotency-Key` and recent-window duplicate customer/SKU/amount warning.
- **`REQ-024`**: Enforce approval-gated cancellation rules (especially post-confirmation or high-value orders) and complete `order_status_history`.

### `MOD-005` — COD Verification & Calling (`REQ-025`–`REQ-030`)
- **`REQ-025`**: Automatically enqueue and assign `verification_tasks` according to tenant COD confirmation rules.
- **`REQ-026`**: Present client-specific verification scripts and order/customer context inside the verification workspace.
- **`REQ-027`**: Log every call attempt with actor, timestamp, duration/notes, and canonical outcome (`CONFIRMED`, `NO_ANSWER`, `BUSY`, `WRONG_NUMBER`, `CANCEL_REQUESTED`, `CALLBACK_REQUESTED`).
- **`REQ-028`**: Schedule delayed BullMQ reminders for `CALLBACK_REQUESTED` and manage max-attempt escalation to Team Lead.
- **`REQ-029`**: Display explainable advisory delivery-risk indicators (e.g., prior RTO count, duplicate unverified orders) without automated "fraud" verdicts.
- **`REQ-030`**: Keep voice call recording disabled by default; require explicit tenant legal/consent flag before exposing any future telephony hook.

### `MOD-006` — Courier & Delivery Management (`REQ-031`–`REQ-036`)
- **`REQ-031`**: Configure client/Operix courier accounts (Pathao, Steadfast, RedX, Paperfly, plus Manual Courier) with secret-managed credentials and pickup stores.
- **`REQ-032`**: Execute preflight validation (BD phone, district/area mapping, COD amount) and single/bulk booking via idempotent `CourierProvider` adapters.
- **`REQ-033`**: Handle provider timeouts/errors explicitly as `UNKNOWN` (`PENDING_RECONCILIATION`) and verify provider state before retry.
- **`REQ-034`**: Ingest courier tracking webhooks (signature-verified) and scheduled polling updates into normalized `shipment_events`.
- **`REQ-035`**: Route `FAILED_DELIVERY` / `RTO` events back into operations follow-up and returns queues.
- **`REQ-036`**: Reconcile courier COD payouts and delivery charges (`courier_settlements`) cleanly separated from Operix subscription accounting.

### `MOD-007` — Returns, Refunds & Exchanges (`REQ-037`–`REQ-042`)
- **`REQ-037`**: Create return/exchange requests linked to delivered/failed orders with reason codes, item quantities, and customer photo evidence.
- **`REQ-038`**: Enforce distinct approval workflow (`REQUESTED` -> `APPROVED`/`REJECTED` -> `PICKUP_BOOKED` -> `RECEIVED` -> `INSPECTED` -> `REFUNDED`/`EXCHANGED`) including client approval where required.
- **`REQ-039`**: Book reverse pickup via courier adapter or manual fallback and record physical condition upon warehouse/seller receipt.
- **`REQ-040`**: Compute eligible refund amount server-side (capping against paid amount unless explicit override permission is granted).
- **`REQ-041`**: Enforce maker-checker separation between refund initiation/approval (`refunds.approve`) and financial execution (`refunds.execute`).
- **`REQ-042`**: Link replacement orders (`exchange_orders`) cleanly back to original return records with full inventory traceability.

### `MOD-008` — Product Catalogue & Basic Inventory (`REQ-043`–`REQ-048`)
- **`REQ-043`**: Manage tenant-scoped product categories, products, variants/SKUs, images, selling price, and permission-restricted cost price.
- **`REQ-044`**: Enforce tenant-scoped SKU uniqueness and active/inactive catalog lifecycle without mutating historic order snapshots.
- **`REQ-045`**: Track stock quantities and configurable low-stock thresholds per variant with real-time low-stock alerts.
- **`REQ-046`**: Record every stock change (order reserve/deduct, return restock, manual adjustment) in an append-only `inventory_movements` ledger requiring reason codes.
- **`REQ-047`**: Support atomic/row-validated CSV bulk product import with downloadable per-row validation error reports.
- **`REQ-048`**: Support tenant-scoped catalog export under permission.

### `MOD-009` — Employee & Workforce Management (`REQ-049`–`REQ-054`)
- **`REQ-049`**: Manage Operix employees, teams, reporting managers, and explicit `staff_client_assignments` / `team_client_assignments`.
- **`REQ-050`**: Configure work shifts, rosters, attendance check-in/out logs, and audited attendance corrections.
- **`REQ-051`**: Manage employee leave requests and approval workflow affecting shift capacity and routing eligibility.
- **`REQ-052`**: Assign operational tasks across inbox, orders, COD, returns, and QA with workload visibility and shift handover notes.
- **`REQ-053`**: Provide quality-contextualized employee productivity dashboards (output alongside QA score and rework rate).
- **`REQ-054`**: Execute immediate offboarding on termination/suspension: revoke all active sessions/tokens, disable access, and list open tasks/conversations for reassignment.

### `MOD-010` — QA, SLA & Service Quality (`REQ-055`–`REQ-060`)
- **`REQ-055`**: Maintain versioned QA templates and scored checklists (immutable once used in a review).
- **`REQ-056`**: Run configurable sampling rules (random %, high-value, complaint-tagged, new-agent) to populate QA review queues.
- **`REQ-057`**: Allow QA reviewers to inspect immutable snapshots of conversations, orders, and call logs without silently altering source records.
- **`REQ-058`**: Automatically create coaching/rework tasks on low QA scores and track employee acknowledgment.
- **`REQ-059`**: Compute SLA metrics (first response, resolution, COD verification, ticket SLA) deterministically from tenant business hours and Bangladesh holiday calendars.
- **`REQ-060`**: Trigger SLA warning/breach escalations with audited pause/exclusion/override logs.

### `MOD-011` — Client Portal (`REQ-061`–`REQ-066`)
- **`REQ-061`**: Provide dedicated `/portal/*` workspace strictly scoped to the authenticated client user's tenant.
- **`REQ-062`**: Surface live operational KPIs, order tracking, courier status, returns, and permitted read-only conversations (stripping internal staff notes).
- **`REQ-063`**: Enable client owners/managers to manage catalog, channel connections, business hours, escalation contacts, and client staff memberships.
- **`REQ-064`**: Provide dedicated Client Approvals inbox (`client_approvals`) recording actor, timestamp, decision, and rationale for refunds, cancellations, and policy overrides.
- **`REQ-065`**: Display subscription usage quotas, issued invoices, payment history, and self-service renewal/payment initiation.
- **`REQ-066`**: Enforce role-based PII masking inside client portal (`CLIENT_STAFF` vs `CLIENT_OWNER` vs `CLIENT_FINANCE_VIEWER`).

### `MOD-012` — Reports & Business Intelligence (`REQ-067`–`REQ-072`)
- **`REQ-067`**: Centralize all KPI formulas (orders, COD conversion, courier delivery/RTO, inbox FRT/RT, SLA %, QA average, staff utilization) in one authoritative specification.
- **`REQ-068`**: Apply tenant configured timezone (`Asia/Dhaka`) consistently to all date-range boundaries and aggregations.
- **`REQ-069`**: Enforce explicit metric separation between seller merchandise/COD value and Operix subscription revenue/profitability.
- **`REQ-070`**: Label incomplete or unverified external provider metrics clearly (e.g., pending courier reconciliation).
- **`REQ-071`**: Generate large CSV/XLSX/PDF exports asynchronously via BullMQ `report-generation` queue (`report_exports`).
- **`REQ-072`**: Deliver report exports via private Cloudflare R2 short-lived signed URLs with automatic expiry and audit logging.

### `MOD-013` — Operix Finance & Subscription Accounting (`REQ-073`–`REQ-078`)
- **`REQ-073`**: Generate recurring and ad-hoc Operix service invoices with immutable issued state (`ISSUED` invoices cannot be edited in place; use `financial_adjustments`).
- **`REQ-074`**: Support subscription payment via Bangladesh gateways (SSLCommerz/bKash/Nagad) with mandatory server-to-server validation and idempotent webhook processing.
- **`REQ-075`**: Support manual MFS/bank payment proof recording and Finance Manager reconciliation.
- **`REQ-076`**: Track Operix operating expenses by category and vendor with maker-checker approval (`finance.expenses.approve`).
- **`REQ-077`**: Maintain Operix employee salary/payroll records per period for cost allocation.
- **`REQ-078`**: Calculate MRR, collection rate, receivables aging, cash flow, and per-client gross contribution profitability.

### `MOD-014` — Sales & Marketing Operations (`REQ-079`–`REQ-084`)
- **`REQ-079`**: Track acquisition campaigns (`campaigns`, `campaign_leads`) and source attribution without fabricating unknown UTM sources.
- **`REQ-080`**: Manage structured sales follow-up sequences and demo scheduling linked to CRM leads.
- **`REQ-081`**: Track client/partner referral attribution and incentive eligibility.
- **`REQ-082`**: Compute funnel conversion rates and Customer Acquisition Cost (CAC) from campaign spend and converted clients.
- **`REQ-083`**: Track upcoming subscription renewals and at-risk churn pipeline separately from new acquisition.
- **`REQ-084`**: Store explicit client consent records before displaying testimonials, case studies, or brand logos (`consent_records`).

### `MOD-015` — Notification Centre (`REQ-085`–`REQ-090`)
- **`REQ-085`**: Route event-driven notifications across In-App (realtime + bell), Email, Web Push, and approved WhatsApp/BTRC A2P SMS channels.
- **`REQ-086`**: Enforce user notification preferences and quiet hours (except critical security/P0 alerts).
- **`REQ-087`**: Manage localized Bangla (`bn`) and English (`en`) notification templates with variable validation.
- **`REQ-088`**: Separate application enqueue state from provider delivery/bounce status via `notification_deliveries` and deduplication keys.
- **`REQ-089`**: Omit sensitive customer PII and financial figures from email subjects and push previews by default.
- **`REQ-090`**: Enforce BTRC A2P SMS registration/masking prerequisites and PDPA opt-in before enabling outbound SMS delivery.

### `MOD-016` — Workflow Automation & AI (`REQ-091`–`REQ-096`)
- **`REQ-091`**: Build immutable versioned workflows (`Trigger -> Conditions -> Actions`); editing an active workflow creates a new draft version.
- **`REQ-092`**: Execute workflows reliably with step-by-step run logs, loop/depth limits (`maxDepth = 5`), retry, and dead-letter inspection.
- **`REQ-093`**: Provide AI assistance (intent classification, thread summary, suggested reply, order-field extraction, FAQ retrieval, duplicate hint) behind a vendor-agnostic `AiProvider` adapter.
- **`REQ-094`**: Require tenant-level AI opt-in (`tenant_settings.ai_enabled`) and strip unnecessary PII before external LLM calls (`ai_prompt_logs` records model/prompt version).
- **`REQ-095`**: Label every AI output clearly as AI-generated and enforce human approval before outbound send or state mutation (`ADR-009`).
- **`REQ-096`**: Degrade gracefully so manual agent workflows operate uninterrupted during AI provider outages.

### `MOD-017` — SOP & Knowledge Base (`REQ-097`–`REQ-102`)
- **`REQ-097`**: Manage internal Operix SOPs and tenant-specific seller knowledge articles categorized and tagged cleanly.
- **`REQ-098`**: Version every article edit and exclude `RETIRED`/`ARCHIVED` versions from inbox and AI retrieval suggestions.
- **`REQ-099`**: Enforce strict visibility boundaries (`INTERNAL_ONLY` vs `TENANT_SHARED` vs `STAFF_ASSIGNED`) so internal SOPs never leak to clients.
- **`REQ-100`**: Provide fast PostgreSQL full-text search across Bangla/English articles directly from the Inbox and COD sidebars.
- **`REQ-101`**: Track mandatory `employee_acknowledgments` whenever critical SOP versions update.
- **`REQ-102`**: Flag articles past their configured review/expiry date for content owner verification.

### `MOD-018` — Security, Privacy & Audit (`REQ-103`–`REQ-108`)
- **`REQ-103`**: Enforce multi-tenant isolation across API guards, tenant repositories, PostgreSQL RLS policies, BullMQ payloads, WebSocket rooms, and R2 keys.
- **`REQ-104`**: Implement Argon2id password hashing, rotating refresh tokens with reuse detection, mandatory TOTP MFA for privileged roles, and instant session revocation.
- **`REQ-105`**: Encrypt sensitive customer PII and channel/courier credentials (`AES-256-GCM` / Secret Manager) with role-based PII masking in UI/API.
- **`REQ-106`**: Maintain append-only, redacted `audit_logs` and `security_events` protected from `UPDATE`/`DELETE` by application DB roles.
- **`REQ-107`**: Support approved customer/tenant data export and deletion/anonymization workflows (`data_requests`) aligned with Bangladesh PDPA 2026 review items.
- **`REQ-108`**: Enforce secure file uploads (allowlist MIME + magic-byte inspection + private R2 bucket + short-lived signed URLs).

### `MOD-019` — Client Support & Service Tickets (`REQ-109`–`REQ-114`)
- **`REQ-109`**: Enable client portal users and staff to create categorized, prioritized support tickets scoped to their tenant.
- **`REQ-110`**: Support ticket assignment, escalation, and linked operational references (order, shipment, invoice).
- **`REQ-111`**: Isolate internal staff ticket notes from client-visible ticket replies at both database query and API serialization layers.
- **`REQ-112`**: Track support SLA clocks (first response and resolution) based on support operating hours and holidays.
- **`REQ-113`**: Collect post-resolution CSAT ratings and feedback from client users.
- **`REQ-114`**: Audit all ticket state transitions, priority changes, and SLA overrides.

### `MOD-020` — Platform Administration & System Operations (`REQ-115`–`REQ-120`)
- **`REQ-115`**: Manage global platform settings, subscription plan definitions, and tenant/global `feature_flags`.
- **`REQ-116`**: Monitor all tenant `channel_connections`, `courier_accounts`, and `payment` providers with token expiry and error telemetry.
- **`REQ-117`**: Provide a `webhook_events` inspector allowing Platform Admins to view sanitized payloads and safely replay failed events idempotently.
- **`REQ-118`**: Provide a BullMQ queue and `job_failures` dead-letter dashboard with controlled, reason-audited retry actions.
- **`REQ-119`**: Expose composite `/health/live` and `/health/ready` dashboards clearly separating app health from external provider availability.
- **`REQ-120`**: Support safe maintenance mode banner/read-only controls, backup status verification logs (`backup_records`), and platform-admin operational impersonation/support policies with mandatory reason & audit.

---

## 8. Non-Functional Requirements (Initial Targets Subject to Load Testing)

| Dimension | Baseline Target | Verification Method |
|---|---|---|
| Availability | `99.5%` monthly uptime (API + Portal + Inbox) | Health probes + uptime alerts |
| Read API Latency (p95) | `< 500 ms` (excluding third-party APIs) | k6 load tests + Pino latency histograms |
| Realtime Event Propagation | `< 3 seconds` from webhook/commit to connected Inbox UI | E2E timing test + Socket.IO telemetry |
| Localization | Complete Bangla (`bn`) and English (`en`) UI + `Asia/Dhaka` formatting | Playwright locale sweep |
| Accessibility | WCAG 2.1 AA keyboard navigation, focus rings, semantic labels | Playwright axe-core checks |
| Backup & Recovery | Daily automated PG backups + PITR; initial target `RPO <= 15m`, `RTO <= 2h` (confirm with owner) | Quarterly restore drill (`PHASE-22`) |
| Regulatory Readiness | Explicit compliance verification checklist for **Bangladesh Personal Data Protection Act, 2026 (Act No. 63 of 2026)** and **BTRC A2P SMS rules** before public launch | Legal sign-off Gate E |
