# 04 — Database ERD & Ownership Overview

**Canonical Physical Schema:** See [DATABASE-DESIGN.md](file:///C:/Sofof_tech_2026/operix-bd/docs/DATABASE-DESIGN.md) for all 124 tables (`DB-001`–`DB-124`), exact PostgreSQL data types, foreign keys, check constraints, indexes, RLS policies, and migration order.

---

## 1. Core Database Principles

- PostgreSQL 18 is the sole system of record (`ADR-005`).
- UUID primary keys across all business tables; UTC `TIMESTAMPTZ` everywhere (`Asia/Dhaka` display conversion).
- Money stored strictly in integer minor units (`BIGINT`, BDT poysha: `100 poysha = 1.00 BDT`).
- Explicit table ownership tiers (`ADR-014`):
  - **`TENANT_SCOPED`** (protected by `tenant_id` + PostgreSQL RLS).
  - **`PLATFORM_INTERNAL`** (Operix leads, campaigns, staff assignments, payroll, expenses — invisible to seller portals).
  - **`GLOBAL_REFERENCE`** & **`SYSTEM_INFRA`** (auth, roles, plans, outbox, idempotency, webhook inbox).
- Immutable historical snapshots on `orders`, `order_items`, `invoices`, `qa_checklists`, `automation_versions`, `knowledge_versions`, and `service_agreements`.

---

## 2. Corrected Master Entity-Relationship Diagram

> [!NOTE]
> Fixes audit contradiction `AUD-C01` and `AUD-C04`: `LEADS` belong to Operix (`PLATFORM_INTERNAL`) and optionally convert into `TENANTS`; Operix staff access client tenants explicitly via `STAFF_CLIENT_ASSIGNMENTS` / `TEAM_CLIENT_ASSIGNMENTS`.

```mermaid
erDiagram
  USERS ||--o{ USER_SESSIONS : has
  USERS ||--o{ USER_ROLES : receives
  ROLES ||--o{ USER_ROLES : assigned
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : included

  USERS ||--o{ TENANT_MEMBERS : joins_client
  TENANTS ||--o{ TENANT_MEMBERS : contains
  USERS ||--o{ EMPLOYEES : profile
  EMPLOYEES ||--o{ TEAM_MEMBERS : belongs_to
  TEAMS ||--o{ TEAM_MEMBERS : groups
  USERS ||--o{ STAFF_CLIENT_ASSIGNMENTS : assigned_to_serve
  TENANTS ||--o{ STAFF_CLIENT_ASSIGNMENTS : served_by
  TEAMS ||--o{ TEAM_CLIENT_ASSIGNMENTS : assigned_to_serve
  TENANTS ||--o{ TEAM_CLIENT_ASSIGNMENTS : served_by_team

  LEAD_SOURCES ||--o{ LEADS : classifies
  LEADS ||--o{ LEAD_ACTIVITIES : logs
  LEADS ||--o{ PROPOSALS : receives
  LEADS ||--o{ CONTRACTS : signs
  LEADS |o--o| TENANTS : converts_to

  TENANTS ||--o| CLIENT_PROFILES : describes
  TENANTS ||--o| CLIENT_ONBOARDING_CHECKLISTS : tracks
  TENANTS ||--o{ SERVICE_AGREEMENTS : accepts
  TENANTS ||--o{ SUBSCRIPTIONS : subscribes
  PLANS ||--o{ SUBSCRIPTIONS : defines
  SUBSCRIPTIONS ||--o{ INVOICES : bills
  INVOICES ||--o{ INVOICE_ITEMS : itemizes
  INVOICES ||--o{ PAYMENTS : paid_by
  INVOICES ||--o{ FINANCIAL_ADJUSTMENTS : adjusts

  TENANTS ||--o{ CHANNEL_CONNECTIONS : connects
  CHANNEL_CONNECTIONS ||--o{ CONVERSATIONS : ingests
  TENANTS ||--o{ CUSTOMERS : owns
  CUSTOMERS ||--o{ CUSTOMER_IDENTITIES : maps
  CUSTOMERS ||--o{ CONVERSATIONS : opens
  CONVERSATIONS ||--o{ MESSAGES : contains
  CONVERSATIONS ||--o{ INTERNAL_NOTES : annotates

  TENANTS ||--o{ PRODUCTS : owns
  PRODUCTS ||--o{ PRODUCT_VARIANTS : has
  PRODUCT_VARIANTS ||--o{ INVENTORY_MOVEMENTS : ledger
  TENANTS ||--o{ ORDERS : owns
  CUSTOMERS ||--o{ ORDERS : places
  CONVERSATIONS |o--o{ ORDERS : originates
  ORDERS ||--o{ ORDER_ITEMS : snapshots
  ORDERS ||--o{ ORDER_STATUS_HISTORY : audits
  ORDERS ||--o| VERIFICATION_TASKS : verifies
  VERIFICATION_TASKS ||--o{ VERIFICATION_ATTEMPTS : logs
  ORDERS ||--o{ SHIPMENTS : dispatches
  SHIPMENTS ||--o{ SHIPMENT_EVENTS : tracks
  ORDERS ||--o{ RETURN_REQUESTS : initiates
  RETURN_REQUESTS ||--o{ RETURN_ITEMS : specifies
  RETURN_REQUESTS ||--o{ REFUNDS : issues

  TENANTS ||--o{ TASKS : scopes
  TENANTS ||--o{ QA_REVIEWS : evaluates
  TENANTS ||--o{ SLA_POLICIES : enforces
  TENANTS ||--o{ AUTOMATION_WORKFLOWS : runs
  TENANTS ||--o{ SUPPORT_TICKETS : opens
  SUPPORT_TICKETS ||--o{ SUPPORT_MESSAGES : threads
  TENANTS ||--o{ AUDIT_LOGS : records
```

---

## 3. Domain Ownership Matrix Summary

| Ownership Class | Table Count | Tables (`DB-xxx`) |
|---|---|---|
| `TENANT_SCOPED` | 73 | `DB-008`–`011`, `DB-019`*, `DB-026`–`029`, `DB-033`, `DB-036`–`042`, `DB-047`–`048`, `DB-050`–`084`, `DB-092`–`100`*, `DB-102`*, `DB-104`–`111`*, `DB-113`–`120`* |
| `PLATFORM_INTERNAL` | 21 | `DB-016`, `DB-021`–`025`, `DB-030`–`032`, `DB-043`–`046`, `DB-085`–`091`, `DB-112` |
| `GLOBAL_REFERENCE` | 12 | `DB-001`, `DB-007`, `DB-012`–`014`, `DB-034`–`035`, `DB-073`, `DB-101`, `DB-121`–`122` |
| `SYSTEM_INFRA` | 10 | `DB-002`–`006`, `DB-015`, `DB-017`–`018`, `DB-020`, `DB-049`, `DB-103`, `DB-123`–`124` |

*\*Tables marked with an asterisk support `tenant_id NULL` for platform-level internal workflows (e.g., internal tasks, internal SOPs, platform audit events), protected by dual-scope RLS policies.*
