# MOD-004 (`M04`) — Order Management

**Execution Phase:** `PHASE-09` | **Requirements:** `REQ-019`–`REQ-024` | **Database Tables:** `DB-066`–`DB-069`, `DB-033`, `DB-065`

---

## 1. Module Purpose
Executes the complete order lifecycle from conversation/manual/CSV intake through server-side pricing, immutable product/address snapshots, inventory reservation, COD verification handoff, courier dispatch, cancellation approvals, and full timeline auditing.

## 2. Business Objectives
- Eliminate manual order-entry math errors and tampered client-side discounts/prices.
- Maintain accurate historical order totals even when seller catalog prices change later.

## 3. Actors & Permissions
- `OPERATIONS_EXECUTIVE` (`ASSIGNED`), `TEAM_LEAD`, `OPERATIONS_MANAGER`, `CLIENT_OWNER`, `CLIENT_MANAGER`, `CLIENT_STAFF` (`OWN`/`ASSIGNED`): `PERM-042`–`PERM-047`.
- `QA_REVIEWER`, `FINANCE_MANAGER`, `CLIENT_FINANCE_VIEWER`: `PERM-042` (Read-only).

## 4. Functional Requirements
- `REQ-019`: Create orders manually (`UI-026`), directly from Inbox conversation (`UI-023` slide-over), or via CSV import (`API-080`) with gap-free/monotonic tenant-scoped `order_number` (`OPX-YYYY-000123`).
- `REQ-020`: Compute `subtotalMinor`, `discountMinor`, `deliveryFeeMinor`, `totalMinor`, and `codCollectibleMinor` strictly on the backend in integer BDT poysha (`100 poysha = 1 BDT`).
- `REQ-021`: Snapshot `product_name_snapshot`, `variant_name_snapshot`, `sku_snapshot`, `unit_price_minor`, and `shipping_address_snapshot` at creation time.
- `REQ-022`: Enforce explicit finite-state machine across all 12 order statuses.
- `REQ-023`: Deduplicate via `Idempotency-Key` AND detect potential recent duplicate customer+SKU orders within configurable window (`24h`) returning confirmable warning.
- `REQ-024`: Enforce approval-gated cancellation for confirmed/post-dispatch or high-value orders (`cancel_client_approval_threshold_minor`), releasing reserved stock upon cancellation.

## 5. Detailed User Stories
- As an **Operations Executive**, while chatting with a buyer in Inbox, I click "Create Order", pick the customer and product variants (`2 x Kurti Size M`), enter delivery charge (`BDT 70` = `7000` poysha), verify the server-calculated total (`BDT 2,470.00`), and submit without risking duplicate creation on a slow connection.
- As a **Client Owner**, when an executive requests cancellation of a high-value confirmed order (`> BDT 5,000`), I receive an approval prompt in `/portal/approvals` before stock is released and the order cancels.

## 6. Complete User Workflows
1. **Create Order (`API-079`):**
   - Caller sends `Idempotency-Key` + `customerId`, optional `sourceConversationId`, `paymentMethod`, `items: [{ productVariantId, quantity }]`, `shippingAddress` (BD phone validated), `discountMinor`, `deliveryFeeMinor`.
   - Server resolves `tenantId` from `X-Tenant-Id`, verifies entitlement quota (`MOD-002`), checks `customerId` and `sourceConversationId` belong to `tenantId`.
   - Inside `TenantDbService.withTenant(tenantId, tx)`: locks selected `product_variants` (`FOR UPDATE`), verifies active status & sufficient stock (or allows backorder only if tenant policy allows), fetches authoritative `selling_price_minor`.
   - Computes: `lineTotalMinor = unitPriceMinor * quantity`; `subtotalMinor = SUM(lineTotalMinor)`; checks `discountMinor <= subtotalMinor`; `totalMinor = subtotalMinor - discountMinor + deliveryFeeMinor`; `codCollectibleMinor = paymentMethod === 'COD' ? totalMinor : 0`.
   - Atomically increments `tenants.order_seq_counter` to generate `order_number`, inserts `orders` (`status = paymentMethod === 'COD' && tenantSettings.codVerificationRequired ? 'PENDING_VERIFICATION' : 'CONFIRMED'`), inserts `order_items`, adjusts stock (`ORDER_RESERVE`) via `CatalogService`, logs `order_status_history`, writes `usage_records`, writes `audit_logs`, and inserts `outbox_events` (`order.created` -> triggers COD task creation if `PENDING_VERIFICATION` + Inbox `ORDER_SUMMARY` card if `sourceConversationId` present).
2. **Cancel Order (`API-084`, `API-085`):**
   - If `DRAFT` or `PENDING_VERIFICATION` and `totalMinor <= cancel_client_approval_threshold_minor`: `orders.cancel.request` cancels immediately, transitions verification task to `CANCELLED`, releases stock (`ORDER_RELEASE`).
   - If `CONFIRMED` / `READY_TO_SHIP` or `totalMinor > threshold`: puts order in `ON_HOLD` (or records pending cancel), creates `client_approvals` (`HIGH_VALUE_CANCEL`), notifies Client Owner / Ops Manager. Once approved (`API-085`), cancels order & releases stock.
   - If `COURIER_BOOKED` / `IN_TRANSIT`: requires courier shipment cancel (`API-099`) first or RTO workflow.

## 7. Frontend Pages & Components
- `UI-026` `/app/operations/orders`, `UI-027` `/app/operations/orders/[id]`, `UI-063` `/portal/orders/*`, Quick Order SlideOver inside `UI-023` Inbox.

## 8. Backend Modules & Services
- `modules/orders/`: `orders.controller.ts`, `orders.service.ts`, `order-pricing.service.ts`, `order-state-machine.ts`, `order-import.service.ts`, `orders.repository.ts`.

## 9. Database Entities & Relationships
- `DB-066` `orders`, `DB-067` `order_items`, `DB-068` `order_status_history`, `DB-069` `order_notes`, `DB-033` `client_approvals`, `DB-065` `inventory_movements`.

## 10. API Endpoints
`API-078`–`API-086`, `API-139`.

## 11. Request DTOs
- `CreateOrderDto` (see `06-API-CONTRACTS.md` §2), `TransitionOrderStatusDto: { toStatus, reason? }`, `CancelRequestDto: { reason }`, `ApproveCancelDto: { decision, reason }`, `AddOrderNoteDto: { body, isClientVisible }`.

## 12. Response DTOs
- `OrderDetailDto`: `{ id, orderNumber, status, paymentMethod, subtotalMinor, discountMinor, deliveryFeeMinor, totalMinor, codCollectibleMinor, shippingAddressSnapshot, items[], statusHistory[], notes[], duplicateWarning? }`.

## 13. Validation Rules
- `items` min length 1, `quantity` integer `1..1000`.
- `shippingAddress.phone` valid BD mobile (`013`–`019`).
- `discountMinor <= subtotalMinor`; `deliveryFeeMinor >= 0`.
- Total cannot be negative (`CHK` in PG + Zod).

## 14. Business Rules
- Client request payload NEVER supplies `unitPriceMinor` or `totalMinor` — always ignored/calculated server-side.
- Product price edits in `MOD-008` never change existing `order_items.unit_price_minor`.
- Once `COURIER_BOOKED` or beyond, line items and address cannot be edited directly via `PATCH /orders/:id`.

## 15. State Transitions
Allowed graph:
- `DRAFT` -> `PENDING_VERIFICATION` | `CONFIRMED` | `CANCELLED`
- `PENDING_VERIFICATION` -> `CONFIRMED` | `ON_HOLD` | `CANCELLED`
- `CONFIRMED` -> `READY_TO_SHIP` | `ON_HOLD` | `CANCELLED`
- `ON_HOLD` -> `PENDING_VERIFICATION` | `CONFIRMED` | `READY_TO_SHIP` | `CANCELLED`
- `READY_TO_SHIP` -> `COURIER_BOOKED` | `ON_HOLD` | `CANCELLED`
- `COURIER_BOOKED` -> `IN_TRANSIT` | `CANCELLED` (only if courier cancel succeeded) | `ON_HOLD`
- `IN_TRANSIT` -> `DELIVERED` | `FAILED_DELIVERY` | `RETURNED`
- `FAILED_DELIVERY` -> `IN_TRANSIT` (reattempt) | `RETURN_REQUESTED` | `RETURNED`
- `DELIVERED` -> `RETURN_REQUESTED`
- `RETURN_REQUESTED` -> `RETURNED` | `DELIVERED` (rejected return)
- Terminal states: `RETURNED`, `CANCELLED` (no outgoing transitions).

## 16. Error & Edge Cases
- Insufficient variant stock -> `422 VALIDATION_ERROR` (`INSUFFICIENT_STOCK` detail naming SKU).
- Invalid state transition (e.g., `DELIVERED -> DRAFT`) -> `422 INVALID_STATE_TRANSITION`.
- Concurrent order creation on last unit in stock -> PostgreSQL `FOR UPDATE` row lock serializes transactions cleanly; second request fails cleanly with `INSUFFICIENT_STOCK`.

## 17. Loading, Empty, Success & Failure UI States
- Order detail timeline skeleton; "No orders yet — Create from Inbox or New Order" empty state; red inline error on stock failure; clear client-approval pending badge when awaiting seller cancel decision.

## 18. Notifications & Events
- `orders.created`, `orders.status_changed` (realtime Socket.IO + optional customer WhatsApp/SMS template if enabled + client approval alert).

## 19. Background Jobs
- Outbox publishes `orders.created` to `cod-verification` queue and `automation-execution` queue (`MOD-016`).

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-066`–`069`; verify `customerId`, `productVariantId`, and `sourceConversationId` all belong to same `tenantId`; strip `isClientVisible = false` notes from portal views.

## 21. Audit Logging Requirements
- Audited: `orders.created`, `orders.updated`, `orders.status_changed`, `orders.cancel_requested`, `orders.cancel_decided`, `orders.note_added`.

## 22. Unit Tests
- `TEST-019` (Unit): `OrderPricingService` computes BDT poysha totals, rejects `discountMinor > subtotalMinor`, ignores tampered prices.
- `TEST-020` (Unit): `OrderStateMachine` accepts all valid paths and throws `INVALID_STATE_TRANSITION` on all illegal jumps.

## 23. Integration Tests
- `TEST-021` (Integration): Concurrent `POST /orders` with `Idempotency-Key` creates only 1 order; stock row lock prevents overselling last 1 unit.
- `TEST-022` (Integration): Changing product price in `MOD-008` does not mutate historical `order_items.unit_price_minor`.

## 24. E2E Tests
- `TEST-023` (Frontend): Create order from Inbox thread -> renders calculated BDT totals and linked order badge.
- `TEST-024` (E2E): Order created -> verified -> courier booked -> delivered -> client portal inspects snapshot & status timeline.

## 25. Acceptance Criteria
- Server calculates totals; snapshots preserved; invalid transitions rejected; idempotency prevents duplicate create; cancel transitions release stock and audit.

## 26. Dependencies on Other Modules
- `MOD-002` (quotas), `MOD-003` (customer & conversation link), `MOD-008` (variants & stock ledger), `MOD-005` (COD), `MOD-006` (courier), `MOD-007` (returns).

## 27. External Integration Dependencies
- None blocking core order engine (courier/notification run asynchronously).

## 28. Definition of Done
- `DB-066`–`069` migrated with RLS, `OrderPricingService` & state machine 100% unit-tested, `UI-026`/`027`/`063` done, `TEST-019`–`024` passing.
