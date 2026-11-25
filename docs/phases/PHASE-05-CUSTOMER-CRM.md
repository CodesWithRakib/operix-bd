# PHASE-05 — Customer Management & CRM Foundation

### A. Phase Overview
- **Objective:** Implement encrypted, tenant-isolated customer profiles (`customers`, `customer_identities`), BD phone normalization + HMAC blind-index search (`phone_search_hash`), role-based PII masking, and controlled duplicate customer merge (`MOD-003`/`MOD-004` customer foundation).
- **Business Value:** Gives agents and sellers a clean unified view of every buyer across channels (Messenger/IG/WhatsApp/Web) without exposing raw PII to unauthorized roles or risking cross-tenant customer leaks.
- **Scope:** `DB-052`, `DB-053`; `API-051`–`API-055`; `UI-024`–`UI-025`, `UI-064`.
- **Dependencies:** `PHASE-04`.
- **Expected Deliverables:** Customer CRUD, encrypted phone/email/address storage, exact blind-index phone lookup, PII masking serializer, transactional customer merge, and Customer directory/360 screens.
- **Estimated Complexity:** Medium.
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** `CustomersModule` (`customers`, `customer_identities`), `AesGcmService` encryption on `primary_phone_encrypted`, `email_encrypted`, `default_address_encrypted`, HMAC-SHA256 `phone_search_hash`, automatic masked display (`017****5678`), `PERM-031` (`customers.pii.unmasked`) enforcement + audit logging when unmasked PII is read, atomic `POST /customers/:id/merge` re-linking identities/conversations/orders, Customer directory & detail UI.
- **Must NOT Be Implemented:** Conversation/Inbox threads (`PHASE-06`), Order creation (`PHASE-09`).
- **Reuses:** `AesGcmService`, `BlindIndexService`, `TenantDbService`, `TenantMembershipGuard`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-06` (Inbox), `PHASE-07` (Channel normalization), `PHASE-08` (Widget), `PHASE-09` (Orders), `PHASE-10` (COD), `PHASE-20` (Data deletion).

### C. Backend Tasks
1. Implement `CustomersService`:
   - `create()`: normalize BD phone `+8801XXXXXXXXX`, compute `phone_search_hash = HMAC_SHA256(pepper, tenantId + ':' + normalizedPhone)`, generate `phone_masked` (`+88017****5678`), encrypt PII fields, check exact duplicate on `phone_search_hash` within `tenant_id`.
   - `findById()` / `search()`: project masked fields by default; decrypt plaintext ONLY if caller holds `PERM-031` AND audit log `customers.pii_viewed` when viewing single unmasked record.
   - `merge(targetId, sourceId)`: inside `TenantDbService.withTenant(tenantId, tx)`, re-point `customer_identities`, future `conversations`/`orders` FK hooks, increment counters, set `source.merged_into_customer_id = targetId`, soft-delete `source`, log `customers.merged`.
2. Enforce strict tenant isolation: no cross-tenant customer lookup exists anywhere in API (`03-USER-JOURNEYS` §13).

### D. Frontend Tasks
1. Build `UI-024` (`/app/operations/customers`) with server-side pagination, exact phone/name search, masked phone indicator with eye-reveal button (if `PERM-031`), Create Customer Drawer.
2. Build `UI-025` (`/app/operations/customers/[id]`) displaying linked channel identities (`MESSENGER`/`INSTAGRAM`/`WHATSAPP`/`WEBSITE_CHAT`), RTO/order counters, notes, and Merge Duplicate Customer modal.
3. Build `UI-064` (`/portal/customers`) tenant-scoped portal customer view respecting `CLIENT_STAFF` PII masking.

### E. Database Tasks
1. **Migration `0005_customers_and_identities.sql`:** Create `DB-052` (`customers`) and `DB-053` (`customer_identities`) with RLS enabled & forced, `IDX(tenant_id, phone_search_hash)`, `UQ(tenant_id, channel, external_user_id)`.

### F. Integration Tasks
- None (pure internal CRM foundation).

### G. Testing Tasks
- **Unit:** Masking formatter (`+8801712345678` -> `+88017****5678`); blind-index hashes isolate identical phone numbers across Tenant A and Tenant B (`HMAC(tenantA:phone) !== HMAC(tenantB:phone)`!).
- **Integration:**
  - Verify DB column `primary_phone_encrypted` never stores plaintext phone.
  - Verify user without `PERM-031` receives masked PII in `GET /customers` & `GET /customers/:id`.
  - Verify Tenant A customer lookup cannot return Tenant B customer (`403`/`404`).
  - Verify customer merge atomically transfers `customer_identities` without violating unique constraints.
- **Frontend & E2E:** Create customer -> search by local phone `01712345678` -> view masked/unmasked -> merge duplicate.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/customers/{customers.module.ts, customers.controller.ts, customers.service.ts, customers.repository.ts}
apps/web/src/features/customers/{api/customers.api.ts, components/{customer-table.tsx, customer-drawer.tsx, merge-customer-dialog.tsx}}
```

### I. Acceptance Criteria
1. Customer PII encrypted at rest in PostgreSQL; searchable via exact normalized phone blind index.
2. Role without `PERM-031` never receives plaintext phone/email/address over HTTP.
3. Merge operation atomic, audited, and idempotent.

### J. Definition of Done
- [ ] `DB-052`–`053` migrated with RLS.
- [ ] `API-051`–`055` validated via Zod & Swagger updated.
- [ ] `UI-024`, `UI-025`, `UI-064` complete in `bn`/`en` with all 5 UI states.
- [ ] Cross-tenant & PII-masking tests pass.
- [ ] Lint, typecheck, and build pass.

### K. Handoff to `PHASE-06`
- **Available:** `CustomersService` (`findOrCreateByExternalIdentity()`, `findByPhone()`, PII encryption/masking).
- **Must Remain Stable:** `customer_identities` uniqueness `(tenant_id, channel, external_user_id)` and `phone_search_hash` calculation.
- **Next Prerequisites:** `PHASE-05` customer repository ready for Inbox thread attachment.
