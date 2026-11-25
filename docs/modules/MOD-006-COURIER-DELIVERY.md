# MOD-006 (`M06`) — Courier & Delivery Management

**Execution Phase:** `PHASE-11` | **Requirements:** `REQ-031`–`REQ-036` | **Database Tables:** `DB-073`–`DB-078`, `DB-066`, `DB-049`

---

## 1. Module Purpose
Integrates Bangladesh courier logistics (Steadfast, Pathao, RedX, Paperfly, plus built-in Manual Courier fallback) to book single/bulk shipments, track parcel statuses via webhooks and scheduled polls, handle delivery failures/RTOs, reconcile uncertain booking timeouts (`UNKNOWN`), and reconcile seller COD settlements separately from Operix billing.

## 2. Business Objectives
- Prevent duplicate parcel bookings on network timeouts or double-clicks.
- Give sellers and operations clear real-time parcel tracking and transparent COD payout reconciliation.

## 3. Actors & Permissions
- `OPERATIONS_EXECUTIVE` (`ASSIGNED`), `TEAM_LEAD`, `OPERATIONS_MANAGER`, `CLIENT_OWNER`, `CLIENT_MANAGER`: `PERM-051`–`PERM-055`.
- `QA_REVIEWER`, `FINANCE_MANAGER`, `CLIENT_STAFF`, `CLIENT_FINANCE_VIEWER`: `PERM-052` (Read-only).

## 4. Functional Requirements
- `REQ-031`: Configure client-owned or Operix-managed courier accounts & pickup stores (`courier_pickup_stores`) with AES-encrypted credentials.
- `REQ-032`: Single (`API-095`) and bulk preflight-validated booking (`API-096`) via normalized `CourierProvider` adapters.
- `REQ-033`: Explicit `UNKNOWN` (`reconciliation_required = true`) status on provider timeout/ambiguous error; mandatory provider check (`API-098`) before retry.
- `REQ-034`: Ingest courier tracking webhooks (`API-153`) and periodic BullMQ tracking polls into normalized `shipment_events`.
- `REQ-035`: Propagate `DELIVERED`, `FAILED_ATTEMPT`, and `RTO_INITIATED`/`RETURNED` back to `orders.status` and `customers.rto_count`.
- `REQ-036`: Record and reconcile `courier_settlements` (`codCollectedMinor`, `courierFeeMinor`, `netPayoutMinor`) strictly separated from Operix subscription accounting (`MOD-013`).

## 5. Detailed User Stories
- As an **Operations Executive**, I select 20 `READY_TO_SHIP` orders, run bulk preflight check (which catches 1 order missing a valid phone/area), confirm booking for the 19 valid orders, and see Steadfast consignment IDs populate without duplicates.
- As a **Team Lead**, when a Steadfast API call times out (`UNKNOWN`), I click "Reconcile Shipment" (`API-098`) which queries `status_by_invoice` and discovers the parcel was actually created on Steadfast—avoiding a costly duplicate booking!

## 6. Complete User Workflows
1. **Single Shipment Booking (`API-095`):** Acquire Redis lock `lock:shipment:order:{orderId}` -> verify `order.status === 'READY_TO_SHIP'` and no active non-cancelled shipment exists -> insert `shipments` (`PENDING_BOOKING`) with `idempotency_key` -> release DB transaction -> invoke `CourierProvider.createShipment()` -> on success update `BOOKED`, `external_shipment_id`, `tracking_number`, transition order -> `COURIER_BOOKED` -> on timeout/5xx update `status = 'UNKNOWN'`, `reconciliation_required = true`, enqueue `shipment.reconcile`.
2. **Tracking Sync & RTO Update:** Webhook (`API-153`) or `courier-tracking` poll receives raw provider status (e.g., RedX `ready-for-delivery` or Steadfast `partial_delivered`) -> normalizes into `shipment_status` -> appends `shipment_events` -> updates `shipments.status` and synced `orders.status` (`IN_TRANSIT`, `DELIVERED`, `FAILED_DELIVERY`, `RETURNED`). On `RETURNED`, increments `customers.rto_count`.

## 7. Frontend Pages & Components
- `UI-029` `/app/operations/courier` (`CourierBoardTabs` incl. purple `Unknown / Needs Reconciliation` tab, `BulkBookingPreflightModal`, `SettlementsReconcileTab`)
- `UI-030` `/app/operations/shipments/[id]` (`TrackingTimeline`, `ReconcileButton`, `CancelShipmentDialog`)
- `UI-066` `/portal/courier`

## 8. Backend Modules & Services
- `modules/courier/`: `courier.controller.ts`, `courier.service.ts`, `reconciliation.service.ts`, `settlements.service.ts`, `courier-booking.processor.ts`, `courier-tracking.processor.ts`.
- `integrations/couriers/`: `SteadfastAdapter`, `PathaoAdapter`, `RedxAdapter`, `PaperflyAdapter` (feature-flagged pending WINGS credentials), `ManualCourierAdapter`.

## 9. Database Entities & Relationships
- `DB-073` `courier_providers`, `DB-074` `courier_accounts`, `DB-075` `courier_pickup_stores`, `DB-076` `shipments`, `DB-077` `shipment_events`, `DB-078` `courier_settlements`.

## 10. API Endpoints
`API-091`–`API-100`, `API-153`.

## 11. Request DTOs
- `CreateCourierAccountDto`: `{ providerCode, accountLabel, ownershipType, credentials, isDefault }`
- `CreateShipmentDto`: `{ orderId, courierAccountId, pickupStoreId?, codAmountMinor?, parcelWeightGrams?, notes? }`
- `BulkBookShipmentsDto`: `{ orderIds: uuid[], courierAccountId: uuid }`
- `RecordSettlementDto`: `{ courierProviderId, shipmentId?, settlementReference, codCollectedMinor, courierFeeMinor, settledAt }`

## 12. Response DTOs
- `CourierAccountDto` (NEVER includes decrypted `credentials`), `ShipmentDto`, `BulkPreflightResultDto` (`{ acceptedOrderIds[], rejected: [{ orderId, orderNumber, reason }] }`), `ShipmentTrackingDto`.

## 13. Validation Rules
- `codAmountMinor` defaults to `orders.cod_collectible_minor` (must be `>= 0`).
- RedX requires `pickupStoreId`; Pathao requires resolved `cityId/zoneId` or smart address string.
- Settlement `netPayoutMinor` computed server-side (`codCollectedMinor - courierFeeMinor`).

## 14. Business Rules
- Manual courier (`MANUAL`) allows immediate consignment/tracking entry without external API keys.
- Cancelling a shipment AFTER `PICKED_UP` / `IN_TRANSIT` cannot call standard API cancel on most BD couriers — requires `PERM-054` and transitions to manual courier support check / RTO expectation rather than fake instant cancel.

## 15. State Transitions
- `PENDING_BOOKING` -> `BOOKED` | `UNKNOWN` | `CANCELLED`
- `UNKNOWN` -> `BOOKED` (found on reconcile) | `PENDING_BOOKING` / safe retry (confirmed NOT created on provider) | `CANCELLED`
- `BOOKED` -> `PICKED_UP` | `IN_TRANSIT` | `CANCELLED`
- `PICKED_UP` -> `IN_TRANSIT` -> `OUT_FOR_DELIVERY` -> `DELIVERED` | `FAILED_ATTEMPT`
- `FAILED_ATTEMPT` -> `OUT_FOR_DELIVERY` | `RTO_INITIATED` -> `RETURNED`

## 16. Error & Edge Cases
- Courier API timeout during booking -> saved as `UNKNOWN`, distributed lock released only after DB update, `shipment.reconcile` runs `status_by_invoice` check.
- Invalid courier API credentials (`401`) -> `courier_accounts.status = 'ERROR'`, notifies Client Owner + Ops Manager.

## 17. Loading, Empty, Success & Failure UI States
- Purple `UNKNOWN` alert cards with "Reconcile Now" button; preflight modal highlights rejected orders in red while allowing clean booking of valid subset.

## 18. Notifications & Events
- `courier.status_changed` (Socket.IO), `courier.booking_unknown` (ops alert), `courier.failed_delivery` (follow-up alert).

## 19. Background Jobs
- `courier-booking` (`shipment.book`, `shipment.reconcile`), `courier-tracking` (`shipment.poll_tracking` every 45m for active shipments).

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-074`–`078`; courier credentials encrypted via AES-256-GCM and redacted from logs/API responses; webhook endpoint verifies provider token/signature.

## 21. Audit Logging Requirements
- Audited: `courier.account_saved`, `courier.shipment_booked`, `courier.reconciled`, `courier.cancelled`, `courier.settlement_recorded`.

## 22. Unit Tests
- `TEST-031` (Unit): Provider payload normalizers map Steadfast/Pathao/RedX statuses cleanly into canonical `shipment_status`.
- `TEST-032` (Unit): `ReconciliationService` resolves `UNKNOWN` shipment to `BOOKED` when provider returns existing consignment via invoice ID.

## 23. Integration Tests
- `TEST-033` (Integration): Concurrent double-book attempt on same `orderId` prevented by Redis lock + unique `shipments` check.
- `TEST-034` (Integration): Timeout from mocked Steadfast API persists `UNKNOWN` (`reconciliation_required=true`) and never auto-creates a duplicate parcel.

## 24. E2E Tests
- `TEST-035` (Frontend): Bulk preflight catches invalid order, books valid ones, renders `UNKNOWN` reconciliation action cleanly.
- `TEST-036` (E2E): Ready-to-ship order -> booked -> webhook `DELIVERED` -> order status & COD settlement reconciled.

## 25. Acceptance Criteria
- Idempotency & reconciliation prevent duplicate booking; `UNKNOWN` isolated visibly; credentials never logged or returned; COD settlements separate from Operix billing.

## 26. Dependencies on Other Modules
- `MOD-004` (Orders), `MOD-007` (RTO -> Returns), `MOD-012` (Delivery BI), `MOD-018` (Secrets & RLS).

## 27. External Integration Dependencies
- Steadfast (`REQUIRES_CREDENTIALS`), Pathao (`REQUIRES_CREDENTIALS`), RedX (`REQUIRES_CREDENTIALS`), Paperfly (`REQUIRES_COMMERCIAL_AGREEMENT`); Manual fallback `READY_TO_IMPLEMENT`.

## 28. Definition of Done
- `DB-073`–`078` migrated with RLS, adapter contracts + Steadfast/Pathao/Manual adapters tested, `UI-029`/`030`/`066` done, `TEST-031`–`036` green.
