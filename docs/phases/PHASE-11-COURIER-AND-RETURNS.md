# PHASE-11 — Courier Booking, Tracking & Returns/Refunds

### A. Phase Overview
- **Objective:** Implement `MOD-006` (Courier & Delivery Management: Steadfast/Pathao/RedX/Paperfly adapter contract + Manual fallback, idempotent single/bulk booking, `UNKNOWN` timeout reconciliation, tracking webhooks/polls, COD settlements) and `MOD-007` (Returns, Refunds & Exchanges: photo evidence, approval gating, warehouse receipt/restock, maker-checker refund execution, replacement orders).
- **Business Value:** Completes the full post-order physical fulfillment and reverse-logistics loop safely without double-booked parcels or unauthorized cash refunds.
- **Scope:** `DB-073`–`DB-084`; `API-091`–`API-108`, `API-153`; `UI-029`–`UI-032`, `UI-066`–`UI-067`.
- **Dependencies:** `PHASE-09`, `PHASE-10`.
- **Expected Deliverables:** Multi-courier adapter layer (Steadfast + Pathao + Manual ready; RedX/Paperfly contract-ready per credentials), `UNKNOWN` reconciliation worker, settlement ledger, and full Return/Refund/Exchange lifecycle.
- **Estimated Complexity:** Very High.
- **External Blockers:** Live provider booking requires pilot seller's Steadfast/Pathao/RedX merchant credentials (`REQUIRES_CREDENTIALS`) and Paperfly WINGS agreement (`REQUIRES_COMMERCIAL_AGREEMENT`); Manual Courier workflow is 100% functional without external approvals.

### B. Exact Implementation Scope
- **Must Be Implemented:** `courier_providers`, AES-encrypted `courier_accounts`, `courier_pickup_stores`, Redis-locked idempotent `shipments`, `CourierProvider` adapters (`Steadfast`, `Pathao`, `Redx`, `Manual`; `Paperfly` behind feature flag until WINGS credentials), `UNKNOWN` timeout handling + `ReconciliationService` (`status_by_invoice`), `POST /webhooks/courier/:provider` + BullMQ `courier-tracking` polling job, `courier_settlements`, `return_requests`, `return_items`, `return_evidences` (R2 signed URLs), `return_approvals` + `client_approvals`, `refunds` maker-checker execution, and `exchange_orders`.
- **Must NOT Be Implemented:** Automated bKash/Nagad consumer payout disbursement APIs (record verified payout `providerReference`/proof manually in v1), seller-facing storefront self-service return portal (public unauthenticated portal out of v1 scope).
- **Reuses:** `OrdersService`, `CatalogService.adjustStock(RETURN_RESTOCK)`, `CustomersService` (`rto_count`), `StorageService`, `AesGcmService`, `WebhooksService`, `OutboxService`.
- **Later Phases Depending on This Phase:** `PHASE-12` (Courier event workflow triggers), `PHASE-15` (Delivery/RTO BI), `PHASE-17` (Client Portal Approvals & Returns views).

### C. Backend Tasks
1. Implement `CourierModule`:
   - `CourierService.bookSingle()`: acquires Redis lock `lock:shipment:order:{orderId}`, checks `order.status === 'READY_TO_SHIP'` and no active non-cancelled shipment, persists `PENDING_BOOKING`, calls `CourierProvider.createShipment()`; on success sets `BOOKED` & `orders -> COURIER_BOOKED`; on timeout/5xx sets `status = 'UNKNOWN'`, `reconciliation_required = true`, enqueues `shipment.reconcile`.
   - `bulkBook()`: runs preflight checks (valid BD phone, address, area mapping) and returns accepted vs rejected list before queuing batch jobs.
   - `ReconciliationService`: polls provider by `orderNumber`/invoice to convert `UNKNOWN -> BOOKED` if parcel already registered, preventing duplicates.
   - `SettlementsService`: computes `netPayoutMinor = codCollectedMinor - courierFeeMinor` strictly separate from Operix billing.
2. Implement `ReturnsModule`:
   - `ReturnsService`: validates `quantityRequested <= ordered - alreadyReturned`, attaches R2 evidence photos, handles approval (`APPROVED`/`REJECTED`), `receive()` atomically restocking approved items via `CatalogService`.
   - `RefundCalculatorService` & `RefundsService`: computes `eligibleAmountMinor` (`0` for unpaid RTO), requires `PERM-059` override for higher amount, enforces maker-checker (`requested_by <> approved_by`) + `client_approvals` before `execute()`.
   - `createExchange()`: atomically creates linked replacement `orders` + `exchange_orders`.

### D. Frontend Tasks
1. Build `UI-029` (`/app/operations/courier`) featuring dedicated purple **`Unknown / Needs Reconciliation`** tab, Bulk Booking Preflight Modal, and Settlements Reconciliation tab.
2. Build `UI-030` (`/app/operations/shipments/[id]`), `UI-031` (`/app/operations/returns`), `UI-032` (`/app/operations/returns/[id]`) with signed evidence gallery, Restock checkboxes, Maker-Checker Refund panel, and Exchange Order link.
3. Build initial portal views (`UI-066`, `UI-067`).

### E. Database Tasks
1. **Migration `0011_courier_and_returns.sql`:** Create `DB-073`–`DB-084` with RLS forced on `DB-074`–`084`, `UQ(tenant_id, idempotency_key)` on `shipments`, `UQ_PARTIAL(courier_provider_id, external_shipment_id)`, `CHK(quantity_requested > 0)`.
2. Seed `DB-073` (`courier_providers`: `STEADFAST`, `PATHAO`, `REDX`, `PAPERFLY`, `MANUAL`).
3. `REVOKE UPDATE, DELETE ON shipment_events, courier_settlements, return_approvals FROM operix_app;`.

### F. Integration Tasks
- **Ready to Implement:** `CourierProvider` interface, `ManualCourierAdapter`, webhook/poll framework, WireMock/Nock adapters for Steadfast/Pathao/RedX.
- **Requires Credentials:** Merchant `Api-Key`/`Secret-Key` (Steadfast), OAuth2 (Pathao), Bearer + `pickup_store_id` (RedX).
- **Requires Commercial Agreement:** Paperfly WINGS official merchant PDF & credentials.

### G. Testing Tasks
- **Unit (`TEST-031`, `032`, `037`, `038`):** Status normalizers; `UNKNOWN` reconciliation resolver; `RefundCalculator` (`0` on unpaid RTO); return quantity cap.
- **Integration (`TEST-033`, `034`, `039`, `040`):**
  - Timeout during Steadfast booking saves `UNKNOWN` (`reconciliation_required=true`) and skips blind duplicate retry.
  - Double-booking same `orderId` rejected cleanly.
  - Maker-checker rejects same user requesting & approving refund (`403`).
  - Restocking return increments variant stock and appends `inventory_movements`.
- **Frontend & E2E (`TEST-035`, `036`, `041`, `042`):** Ready-to-Ship -> Book Courier -> Reconcile/Deliver -> Return Request -> Client Approve -> Receive & Restock -> Execute Refund E2E.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  modules/courier/{courier.module.ts, courier.controller.ts, courier.service.ts, reconciliation.service.ts, settlements.service.ts, courier.processor.ts}
  modules/returns/{returns.module.ts, returns.controller.ts, returns.service.ts, refund-calculator.service.ts, refunds.service.ts}
  integrations/couriers/{courier-provider.interface.ts, steadfast.adapter.ts, pathao.adapter.ts, redx.adapter.ts, paperfly.adapter.ts, manual.adapter.ts}
apps/web/src/features/{courier,returns}/{api/*, components/*}
```

### I. Acceptance Criteria
1. Timeout bookings never show false success and never auto-duplicate.
2. Courier credentials encrypted and never exposed in logs/UI.
3. Refund request, approval, and execution strictly separated with maker-checker enforcement.

### J. Definition of Done
- [ ] `DB-073`–`084` migrated with RLS & `courier_providers` seed.
- [ ] `API-091`–`108`, `153` implemented & Swagger documented.
- [ ] Steadfast/Pathao/Manual adapters + reconciliation job verified.
- [ ] `UI-029`–`032`, `066`–`067` complete (`bn`/`en`, all 5 states).
- [ ] `TEST-031`–`042` green.

### K. Handoff to `PHASE-12`
- **Available:** Complete core operations loop (Inbox -> Order -> COD -> Courier -> Returns/Refunds).
- **Must Remain Stable:** Outbox event names (`orders.status_changed`, `courier.status_changed`, `returns.*`), `CourierProvider` interface.
- **Next Prerequisites:** Core events flowing through `outbox_events` ready for Workflow Automation & Knowledge/AI (`PHASE-12`).
