# PHASE-09 — Product Catalogue & Order Management

### A. Phase Overview
- **Objective:** Implement `MOD-008` (Product Catalogue, Variants, Stock Ledger, CSV Import/Export) and `MOD-004` (Order Management: manual, Inbox-linked & CSV orders, server-side BDT poysha pricing, immutable snapshots, duplicate detection, stock reservation, state machine, and approval-gated cancellation).
- **Business Value:** Delivers core revenue/order operations directly from customer conversations while eliminating pricing mistakes and overselling.
- **Scope:** `DB-061`–`DB-069`, `DB-033`; `API-069`–`API-086`; `UI-026`–`UI-027`, `UI-033`–`UI-034`, `UI-063`, `UI-065`, Inbox Order SlideOver.
- **Dependencies:** `PHASE-05`, `PHASE-06`.
- **Expected Deliverables:** Complete Catalog CRUD + CSV import with downloadable error report, `inventory_movements` ledger, Order Engine with BDT poysha calculations, snapshots, idempotent creation, and cancellation workflow.
- **Estimated Complexity:** High (ACID transactions, stock locking, state machine).
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** Categories, products, variants (`UQ(tenant_id, sku)`), R2 images, `cost_price_minor` restricted by `PERM-062`, append-only `inventory_movements`, bulk CSV product import (`API-076`), `OrderPricingService` (server-side BDT poysha calculation), `OrderStateMachine`, atomic `tenants.order_seq_counter` sequential `order_number`, `order_items` price/SKU snapshots, `shipping_address_snapshot`, Inbox Create-Order drawer (`source_conversation_id`), recent-window duplicate order warning, `order_notes` (`is_client_visible`), and `client_approvals` integration for high-value cancellations.
- **Must NOT Be Implemented:** Multi-warehouse bin WMS, COD call queue (`PHASE-10`), Courier API bookings (`PHASE-11`), Returns (`PHASE-11`).
- **Reuses:** `CustomersService`, `InboxService` (`ORDER_SUMMARY` card emit), `StorageService`, `TenantDbService`, `UsageMeteringService`, `IdempotencyInterceptor`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-10` (COD), `PHASE-11` (Courier & Returns), `PHASE-14` (QA), `PHASE-15` (BI), `PHASE-17` (Client Portal).

### C. Backend Tasks
1. Implement `CatalogModule` (`categories`, `products`, `variants`, `adjustStock()` with `SELECT ... FOR UPDATE`, `inventory_movements`, `CatalogImportService` using exact decimal-string poysha parsing + CSV error report writer).
2. Implement `OrdersModule`:
   - `OrderPricingService`: validates `quantity > 0`, `discountMinor <= subtotalMinor`, `deliveryFeeMinor >= 0`, ignores any client-submitted prices, calculates `totalMinor` & `codCollectibleMinor`.
   - `OrderStateMachine`: validates all transitions across 12 `order_status` values (`422 INVALID_STATE_TRANSITION`).
   - `OrdersService.create()`: checks `Idempotency-Key`, verifies customer/conversation belong to tenant, detects duplicate `(customerId, variantIds)` in last 24h (returning warning if `confirmDuplicate !== true`), locks variants `FOR UPDATE`, reserves stock (`ORDER_RESERVE`), increments `tenants.order_seq_counter`, saves `orders` + `order_items` + `order_status_history` + `usage_records` + `audit_logs` + `outbox_events` (`orders.created`), returns server totals.
   - `OrdersService.requestCancel()` & `approveCancel()`: enforces `cancel_client_approval_threshold_minor`, emits `client_approvals` (`HIGH_VALUE_CANCEL`) when required, and releases reserved stock (`ORDER_RELEASE`) on cancel.

### D. Frontend Tasks
1. Build `UI-033` (`/app/operations/products`) & `UI-034` (`/app/operations/inventory`) + CSV Import Modal with downloadable per-row error CSV + Reasoned Stock Adjustment Modal.
2. Build `UI-026` (`/app/operations/orders`), `UI-027` (`/app/operations/orders/[id]`), and wire Inbox Right-Rail **"Create Order" SlideOverDrawer** inside `UI-023` (auto-loads customer, links `sourceConversationId`, shows server-computed live total preview before submit).
3. Build initial portal catalog/order views (`UI-063`, `UI-065`) ready for `PHASE-17` shell.

### E. Database Tasks
1. **Migration `0009_catalog_and_orders.sql`:** Create `DB-061`–`DB-069` & `DB-033` (`client_approvals`) with RLS forced on every table, `CHK` constraints preventing negative prices/quantities/totals, `UQ(tenant_id, sku) WHERE deleted_at IS NULL`, `UQ(tenant_id, order_number)`.
2. `REVOKE UPDATE, DELETE ON inventory_movements, order_status_history FROM operix_app;`.

### F. Integration Tasks
- **Ready to Implement:** Local MinIO/R2 product images & CSV error reports.

### G. Testing Tasks
- **Unit (`TEST-019`, `020`, `043`, `044`):** BDT decimal string -> poysha (`"149.99"` -> `14999`); `OrderPricingService` rejects `discount > subtotal`; `OrderStateMachine` rejects illegal transitions; CSV parser isolates error rows.
- **Integration (`TEST-021`, `022`, `045`, `046`):**
  - Concurrent `POST /orders` for last 1 stock unit succeeds once and rejects second with `INSUFFICIENT_STOCK`.
  - Editing product price does not alter historical `order_items.unit_price_minor`.
  - `GET /products` omits `costPriceMinor` when caller lacks `PERM-062`.
  - Tenant A and Tenant B create identical SKU `"SKU-001"` cleanly without conflict.
- **Frontend & E2E (`TEST-023`, `024`, `047`, `048`):** Create product -> create order from Inbox -> adjust stock -> cancel order -> verify stock released & movement ledger intact.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/
  catalog/{catalog.module.ts, catalog.controller.ts, catalog.service.ts, catalog-import.service.ts}
  orders/{orders.module.ts, orders.controller.ts, orders.service.ts, order-pricing.service.ts, order-state-machine.ts, order-import.service.ts}
apps/web/src/features/{catalog,orders}/{api/*, components/*}
```

### I. Acceptance Criteria
1. All order totals calculated server-side in integer BDT poysha; product/address snapshots immutable.
2. Duplicate order idempotency + stock row locking verified under concurrency test.
3. CSV product import never leaves partially corrupted catalog rows on failure.

### J. Definition of Done
- [ ] `DB-061`–`069`, `DB-033` migrated with RLS & `CHECK` constraints.
- [ ] `API-069`–`086` implemented & Swagger documented.
- [ ] `UI-026`, `027`, `033`, `034` + Inbox Order Drawer complete in `bn`/`en`.
- [ ] `TEST-019`–`024` and `TEST-043`–`048` passing.

### K. Handoff to `PHASE-10`
- **Available:** `OrdersService`, `orders.created` outbox event, `PENDING_VERIFICATION` initial state for COD orders.
- **Must Remain Stable:** `orders` pricing schema, `order_status` transitions, `CatalogService.adjustStock()`.
- **Next Prerequisites:** Orders entering `PENDING_VERIFICATION` ready for COD Calling Queue (`PHASE-10`).
