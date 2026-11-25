# 11 — Phase-by-Phase Development Roadmap

**Execution Protocol:** [PHASE-EXECUTION-GUIDE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-GUIDE.md)  
**Master Checklist:** [PHASE-EXECUTION-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-CHECKLIST.md)

---

## 1. Delivery Principles

- All 20 modules (`MOD-001`–`MOD-020`) are committed scope (`ADR-003`).
- Execution follows 24 dependency-ordered vertical-slice phases (`PHASE-00`–`PHASE-23`) consolidating the original 7 high-level milestones into deterministic developer blueprints.
- A phase is complete only when database migrations, backend enforcement, frontend UI states, unit/integration/E2E tests, Swagger docs, and runbooks pass (`PHASE-XX` Section J).

---

## 2. Granular 24-Phase Execution Index (`docs/phases/`)

| Phase | Milestone Group | Module(s) | Deliverable Summary | Blueprint |
|---|---|---|---|---|
| `PHASE-00` | Discovery | All | Repository audit, `ADR-001`–`020` freeze, owner question defaults | [PHASE-00](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-00-AUDIT-AND-DECISIONS.md) |
| `PHASE-01` | Foundation | Infra | Monorepo, Next.js 16, NestJS 12, Worker, `@operix/contracts`, `@operix/ui`, Docker, CI | [PHASE-01](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-01-PROJECT-FOUNDATION.md) |
| `PHASE-02` | Foundation | `MOD-018` | PostgreSQL 18 + Drizzle, `tenants`, `FORCE RLS`, `TenantDbService`, Outbox, Idempotency, Audit | [PHASE-02](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-02-DATABASE-MULTITENANCY.md) |
| `PHASE-03` | Identity & RBAC | `MOD-018`, `020`, `009` | Argon2id, HttpOnly/CSRF, refresh rotation, TOTP MFA, 13-role RBAC (`PERM-001`–`105`), Auth UI | [PHASE-03](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-03-AUTH-AND-RBAC.md) |
| `PHASE-04` | CRM & Orgs | `MOD-001`, `002`, `014` | Lead pipeline + conversion, Onboarding checklist, Service agreements, Plans/Entitlements, Staff-Client assignments | [PHASE-04](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-04-CLIENT-ORGS-ONBOARDING-CRM.md) |
| `PHASE-05` | Customers | `MOD-003`/`004` | Encrypted customers (`AES-GCM`), HMAC `phone_search_hash`, PII masking, duplicate merge | [PHASE-05](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-05-CUSTOMER-CRM.md) |
| `PHASE-06` | Core Ops | `MOD-003` | 3-panel Unified Inbox, cursor timeline, private `internal_notes`, R2 magic-byte storage, Socket.IO | [PHASE-06](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-06-UNIFIED-INBOX.md) |
| `PHASE-07` | Channels | `MOD-003` | Meta Messenger, Instagram & WhatsApp Cloud adapters, `X-Hub-Signature-256`, 24h/template policies | [PHASE-07](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-07-MESSAGING-CHANNELS.md) |
| `PHASE-08` | Channels | `MOD-003` | Embeddable Website Live Chat (`apps/widget`), Shadow DOM, visitor JWT, CORS origin allowlist | [PHASE-08](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-08-WEBSITE-LIVE-CHAT.md) |
| `PHASE-09` | Commerce | `MOD-008`, `MOD-004` | Catalog/SKU/Stock ledger + CSV import; Orders engine, BDT poysha pricing, snapshots, cancel approvals | [PHASE-09](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-09-CATALOG-AND-ORDERS.md) |
| `PHASE-10` | COD Ops | `MOD-005` | COD verification queue, client scripts, call outcomes, delayed callbacks, advisory risk flags | [PHASE-10](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-10-COD-VERIFICATION.md) |
| `PHASE-11` | Logistics | `MOD-006`, `MOD-007` | BD Courier adapters (Steadfast/Pathao/RedX/Manual), `UNKNOWN` reconciliation, COD settlements, Returns/Refunds/Exchanges | [PHASE-11](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-11-COURIER-AND-RETURNS.md) |
| `PHASE-12` | Automation/KB | `MOD-016`, `MOD-017` | Versioned workflow engine (`maxDepth=5`), PII-redacted human-reviewed AI drafts, FTS SOP/KB & acknowledgments | [PHASE-12](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-12-AUTOMATION-KNOWLEDGE-AI.md) |
| `PHASE-13` | Workforce | `MOD-009` | Teams, employees, shifts, attendance corrections, leave approvals, tasks, shift handover, offboarding | [PHASE-13](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-13-WORKFORCE-MANAGEMENT.md) |
| `PHASE-14` | Quality/SLA | `MOD-010` | Immutable QA checklist versions, sampling, read-only scorer, rework tasks, BD business-hours/holiday SLA engine | [PHASE-14](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-14-QA-AND-SLA.md) |
| `PHASE-15` | Analytics | `MOD-012` | Centralized KPI definitions, `Asia/Dhaka` BI dashboards, async CSV/XLSX/PDF exports via signed R2 URLs | [PHASE-15](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-15-ANALYTICS-AND-REPORTS.md) |
| `PHASE-16` | Finance | `MOD-013` | Immutable invoices, SSLCommerz/MFS verification, billing cron, expenses maker-checker, payroll, contribution P&L | [PHASE-16](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-16-BILLING-AND-FINANCE.md) |
| `PHASE-17` | Portal/Support | `MOD-011`, `MOD-019` | Mobile-ready `/portal/*` seller workspace, Client Approvals Hub, SLA Support Tickets & CSAT | [PHASE-17](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-17-CLIENT-PORTAL-AND-SUPPORT.md) |
| `PHASE-18` | Platform Ops | `MOD-020` | `/platform/*` super-admin console, app vs provider health, webhook replay, DLQ job recovery, feature flags | [PHASE-18](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-18-INTERNAL-AND-SUPER-ADMIN.md) |
| `PHASE-19` | Notifications | `MOD-015` | Multi-channel Notification Centre (`bn`/`en`), quiet hours, BTRC-gated SMS, Socket.IO Redis adapter & reconnect sync | [PHASE-19](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-19-NOTIFICATIONS-AND-REALTIME.md) |
| `PHASE-20` | Hardening | `MOD-018` | Data export/deletion workflows, API keys, full RLS sweep, log redaction audit, `EXPLAIN ANALYZE`, k6 load testing | [PHASE-20](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-20-SECURITY-AND-PERFORMANCE.md) |
| `PHASE-21` | Full QA | All | Full `TEST-001`–`140` regression, chaos drills, `axe-core` accessibility, `bn`/`en` parity, bug-free Gate A & B | [PHASE-21](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-21-TESTING-AND-BUGFIXING.md) |
| `PHASE-22` | Launch | All | Singapore production infra, monitoring/alerts, tested backup restore drill, Gates C–E sign-off, pilot launch | [PHASE-22](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-22-DEPLOYMENT-AND-LAUNCH.md) |
| `PHASE-23` | Stabilization | All | 30-day pilot telemetry, Month-1 billing & COD settlement reconciliation, capacity/pricing calibration, v1.1 backlog | [PHASE-23](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-23-POST-LAUNCH-STABILIZATION.md) |
