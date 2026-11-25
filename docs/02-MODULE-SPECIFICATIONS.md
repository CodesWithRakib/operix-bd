# 02 — Module Specifications Index & Cross-Cutting Rules

**Scope:** All 20 approved product modules (`MOD-001`–`MOD-020`, preserving legacy aliases `M01`–`M20`) remain in committed scope (`ADR-003`).  
**Detailed 28-Section Blueprints:** Located in `docs/modules/` for modular developer/agent consumption.

---

## 1. Cross-Cutting Standards Applicable to Every Module

1. **Tenant Isolation:** Every tenant-owned entity enforces `tenant_id` inside `TenantDbService.withTenant()` + PostgreSQL RLS (`DATABASE-DESIGN.md`).
2. **Backend Authorization:** Every API action enforces JWT auth, session revocation check, tenant membership/staff-client assignment, RBAC `PERM-xxx` key, resource scope, and subscription entitlement (`05-PERMISSIONS-RBAC.md`).
3. **Validation:** Single Zod contract schema source in `packages/contracts` (`API-STANDARDS.md`).
4. **Money & Time:** Integer `BIGINT` BDT poysha minor units (`100 poysha = 1 BDT`); UTC `TIMESTAMPTZ` storage with tenant timezone (`Asia/Dhaka`) presentation.
5. **Auditability & State Safety:** Explicit state machines (`422 INVALID_STATE_TRANSITION`), redacted append-only `audit_logs`, idempotent mutations, and `UNKNOWN` external outcomes requiring reconciliation.
6. **UI Completeness:** Every screen implements Loading, Empty, Error (with `requestId`), Permission Denied, and Success states plus Bangla (`bn`) and English (`en`) localization (`FRONTEND-ARCHITECTURE.md`).
7. **Verification:** Every module ships with unit, integration (including negative cross-tenant tests), frontend, and E2E coverage (`TEST-STRATEGY.md`).

---

## 2. Master Index of All 20 Modules

| Module ID | Legacy Alias | Module Name | Requirements | Target Phase(s) | Detailed Specification |
|---|---|---|---|---|---|
| `MOD-001` | `M01` | Client CRM & Sales Pipeline | `REQ-001`–`REQ-006` | `PHASE-04` | [MOD-001-CLIENT-CRM-PIPELINE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-001-CLIENT-CRM-PIPELINE.md) |
| `MOD-002` | `M02` | Client Onboarding & Subscription | `REQ-007`–`REQ-012` | `PHASE-04`, `16` | [MOD-002-CLIENT-ONBOARDING-SUBSCRIPTION.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-002-CLIENT-ONBOARDING-SUBSCRIPTION.md) |
| `MOD-003` | `M03` | Unified Inbox & Omnichannel Messaging | `REQ-013`–`REQ-018` | `PHASE-05`–`08` | [MOD-003-UNIFIED-INBOX.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-003-UNIFIED-INBOX.md) |
| `MOD-004` | `M04` | Order Management | `REQ-019`–`REQ-024` | `PHASE-09` | [MOD-004-ORDER-MANAGEMENT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-004-ORDER-MANAGEMENT.md) |
| `MOD-005` | `M05` | COD Verification & Calling | `REQ-025`–`REQ-030` | `PHASE-10` | [MOD-005-COD-VERIFICATION.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-005-COD-VERIFICATION.md) |
| `MOD-006` | `M06` | Courier & Delivery Management | `REQ-031`–`REQ-036` | `PHASE-11` | [MOD-006-COURIER-DELIVERY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-006-COURIER-DELIVERY.md) |
| `MOD-007` | `M07` | Returns, Refunds & Exchanges | `REQ-037`–`REQ-042` | `PHASE-11` | [MOD-007-RETURNS-REFUNDS-EXCHANGES.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-007-RETURNS-REFUNDS-EXCHANGES.md) |
| `MOD-008` | `M08` | Product Catalogue & Basic Inventory | `REQ-043`–`REQ-048` | `PHASE-09` | [MOD-008-PRODUCT-CATALOG-INVENTORY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-008-PRODUCT-CATALOG-INVENTORY.md) |
| `MOD-009` | `M09` | Employee & Workforce Management | `REQ-049`–`REQ-054` | `PHASE-03`, `13` | [MOD-009-WORKFORCE-MANAGEMENT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-009-WORKFORCE-MANAGEMENT.md) |
| `MOD-010` | `M10` | QA, SLA & Service Quality | `REQ-055`–`REQ-060` | `PHASE-14` | [MOD-010-QA-SLA-QUALITY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-010-QA-SLA-QUALITY.md) |
| `MOD-011` | `M11` | Client Portal | `REQ-061`–`REQ-066` | `PHASE-17` | [MOD-011-CLIENT-PORTAL.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-011-CLIENT-PORTAL.md) |
| `MOD-012` | `M12` | Reports & Business Intelligence | `REQ-067`–`REQ-072` | `PHASE-15` | [MOD-012-REPORTS-BI.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-012-REPORTS-BI.md) |
| `MOD-013` | `M13` | Operix Finance & Subscription Accounting | `REQ-073`–`REQ-078` | `PHASE-16` | [MOD-013-OPERIX-FINANCE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-013-OPERIX-FINANCE.md) |
| `MOD-014` | `M14` | Sales & Marketing Operations | `REQ-079`–`REQ-084` | `PHASE-04`, `15` | [MOD-014-SALES-MARKETING-OPS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-014-SALES-MARKETING-OPS.md) |
| `MOD-015` | `M15` | Notification Centre | `REQ-085`–`REQ-090` | `PHASE-19` | [MOD-015-NOTIFICATION-CENTRE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-015-NOTIFICATION-CENTRE.md) |
| `MOD-016` | `M16` | Workflow Automation & AI | `REQ-091`–`REQ-096` | `PHASE-12` | [MOD-016-AUTOMATION-AI.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-016-AUTOMATION-AI.md) |
| `MOD-017` | `M17` | SOP & Knowledge Base | `REQ-097`–`REQ-102` | `PHASE-12` | [MOD-017-SOP-KNOWLEDGE-BASE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-017-SOP-KNOWLEDGE-BASE.md) |
| `MOD-018` | `M18` | Security, Privacy & Audit | `REQ-103`–`REQ-108` | `PHASE-02`–`03`, `20` | [MOD-018-SECURITY-PRIVACY-AUDIT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-018-SECURITY-PRIVACY-AUDIT.md) |
| `MOD-019` | `M19` | Client Support & Service Tickets | `REQ-109`–`REQ-114` | `PHASE-17` | [MOD-019-CLIENT-SUPPORT-TICKETS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-019-CLIENT-SUPPORT-TICKETS.md) |
| `MOD-020` | `M20` | Platform Administration & System Operations | `REQ-115`–`REQ-120` | `PHASE-03`, `18` | [MOD-020-PLATFORM-ADMIN-OPS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/modules/MOD-020-PLATFORM-ADMIN-OPS.md) |
