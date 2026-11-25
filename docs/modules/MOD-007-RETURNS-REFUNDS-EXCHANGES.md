# MOD-007 (`M07`) — Returns, Refunds & Exchanges

**Execution Phase:** `PHASE-11` | **Requirements:** `REQ-037`–`REQ-042` | **Database Tables:** `DB-079`–`DB-084`, `DB-033`, `DB-065`, `DB-066`

---

## 1. Module Purpose
Governs post-delivery and failed-delivery returns, customer photo evidence intake, seller/manager return approvals, reverse pickup logistics, physical receipt & inventory restocking, maker-checker refund calculation/execution, and replacement exchange order creation.

## 2. Business Objectives
- Eliminate unauthorized refunds, unverified return claims, and unrecorded restocked inventory.
- Enforce client ownership over return and refund financial decisions via explicit approvals.

## 3. Actors & Permissions
- `OPERATIONS_EXECUTIVE` (`PERM-056`, `PERM-057` request only), `TEAM_LEAD` (`PERM-058`), `OPERATIONS_MANAGER` (`PERM-058`, `PERM-059`), `FINANCE_MANAGER` (`PERM-060` execute), `CLIENT_OWNER` (`PERM-058`, `PERM-059`, `PERM-077` client approval), `CLIENT_MANAGER` (`PERM-056`–`058`), `CLIENT_STAFF`/`CLIENT_FINANCE_VIEWER` (`PERM-056` Read-only).

## 4. Functional Requirements
- `REQ-037`: Create return/exchange requests (`RETURN_REFUND` | `EXCHANGE`) linked to `order_items` with reason code and private R2 customer photo evidence.
- `REQ-038`: Enforce separate states for request, approval (`return_approvals` + `client_approvals`), receipt, and refund execution.
- `REQ-039`: Optional reverse pickup booking (`MOD-006`) and item-level `quantity_received`, `received_condition`, and `restock_approved`.
- `REQ-040`: Server-calculated `eligible_amount_minor` capped at delivered item value (plus delivery fee only if seller policy/defect applies); overriding requires `PERM-059` + reason.
- `REQ-041`: Strict maker-checker separation on refunds (`requested_by <> approved_by` and distinct `executed_by` or authorized client approval).
- `REQ-042`: Create replacement order (`exchange_orders`) linked back to `return_request_id` computing any price difference (`price_difference_minor`).

## 5. Detailed User Stories
- As an **Operations Executive**, when a buyer sends a damaged product photo in Inbox, I create a Return Request (`API-102`), attach the photo evidence, and submit it for seller approval.
- As a **Client Owner**, I inspect the damage photo in `/portal/returns/[id]`, approve the return, and later approve the calculated BDT 1,200.00 bKash refund before execution is permitted.

## 6. Complete User Workflows
1. **Return Request & Approval (`API-102`, `API-104`):** Staff creates return (`REQUESTED`), server checks `quantityRequested <= orderItem.quantity - alreadyReturnedQty` -> transitions order to `RETURN_REQUESTED` -> if tenant policy requires client review, creates `client_approvals` -> Client Owner / Ops Manager approves (`APPROVED`) or rejects (`REJECTED`).
2. **Pickup, Receive & Restock (`API-105`):** Reverse pickup booked (optional) -> when parcel arrives, staff records `receivedCondition` (`GOOD` | `DAMAGED` | `WRONG_ITEM`) and per-item `quantityReceived` + `restockApproved` -> `restockApproved === true` calls `CatalogService.adjustStock(RETURN_RESTOCK)` inside the same transaction.
3. **Refund Approval & Execution (`API-106`, `API-107`):** Server computes `eligibleAmountMinor` -> if `approvedAmountMinor > eligibleAmountMinor`, checks `PERM-059` override -> creates `refunds` (`PENDING_APPROVAL`) -> distinct approver approves (`APPROVED`) -> Finance/Authorized executor records execution (`providerReference` e.g., bKash TxID, proof) -> sets `COMPLETED` + `return_requests.status = 'REFUNDED'`.

## 7. Frontend Pages & Components
- `UI-031` `/app/operations/returns`, `UI-032` `/app/operations/returns/[id]`, `UI-067` `/portal/returns` & `[id]`.

## 8. Backend Modules & Services
- `modules/returns/`: `returns.controller.ts`, `returns.service.ts`, `refund-calculator.service.ts`, `refunds.service.ts`.

## 9. Database Entities & Relationships
- `DB-079` `return_requests`, `DB-080` `return_items`, `DB-081` `return_evidences`, `DB-082` `return_approvals`, `DB-083` `refunds`, `DB-084` `exchange_orders`.

## 10. API Endpoints
`API-101`–`API-108`, `API-139`.

## 11. Request DTOs
- `CreateReturnDto`, `DecideReturnDto`, `ReceiveReturnDto`, `CreateRefundDto`, `ExecuteRefundDto`, `CreateExchangeOrderDto`.

## 12. Response DTOs
- `ReturnDetailDto` (includes signed short-lived R2 evidence URLs, item quantities, approvals, refund/exchange records).

## 13. Validation Rules
- Cannot return more units than ordered minus previous active returns (`quantityRequested <= remainingReturnable`).
- `overrideAmountMinor > eligibleAmountMinor` rejected without `overrideReason` (`>= 10` chars) and `PERM-059`.
- `ExecuteRefundDto` requires `providerReference` (unless `method === 'STORE_CREDIT'`).

## 14. Business Rules
- Request, approval, receipt, and execution are distinct non-collapsible transitions.
- Refund execution ALWAYS fails if `requested_by === approved_by` (maker-checker) or pending `client_approvals` is unresolved.
- COD orders that were never delivered (`FAILED_DELIVERY`/`RTO` without payment) have `eligible_amount_minor = 0` (`COD` not yet collected!).

## 15. State Transitions
- **Return:** `REQUESTED` -> `APPROVED` | `REJECTED` | `CANCELLED`; `APPROVED` -> `PICKUP_BOOKED` | `RECEIVED`; `PICKUP_BOOKED` -> `RECEIVED`; `RECEIVED` -> `INSPECTED` -> `REFUNDED` | `EXCHANGED`.
- **Refund:** `PENDING_APPROVAL` -> `APPROVED` | `REJECTED`; `APPROVED` -> `PROCESSING` -> `COMPLETED` | `FAILED` | `UNKNOWN`.

## 16. Error & Edge Cases
- Same actor attempts to request and approve/execute refund -> `403 PERMISSION_DENIED` (`MAKER_CHECKER_VIOLATION`).
- Refund attempted on COD order that returned via RTO unpaid -> `eligibleAmountMinor = 0` prevents erroneous cash refund.

## 17. Loading, Empty, Success & Failure UI States
- Signed photo evidence gallery with lightbox + broken-file fallback; explicit step tracker (`Requested -> Approved -> Received -> Refunded`).

## 18. Notifications & Events
- `returns.requested`, `returns.client_approval_needed`, `refunds.executed`.

## 19. Background Jobs
- Reverse pickup sync reuses `MOD-006` `courier-tracking` queue.

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-079`–`084`; evidence photos stored in private R2 bucket with magic-byte verification and 15-min signed URLs; maker-checker enforced server-side.

## 21. Audit Logging Requirements
- Audited: `returns.created`, `returns.decided`, `returns.received`, `refunds.requested`, `refunds.approved`, `refunds.executed`, `returns.exchange_created`.

## 22. Unit Tests
- `TEST-037` (Unit): `RefundCalculatorService` computes eligible amount accurately (including COD unpaid = 0 and partial quantity return).
- `TEST-038` (Unit): Return quantity guard prevents returning 3 units when 2 were ordered.

## 23. Integration Tests
- `TEST-039` (Integration): Maker-checker rejects same user requesting and approving refund (`403`); distinct approver succeeds.
- `TEST-040` (Integration): `POST /returns/:id/receive` with `restockApproved=true` increments variant stock and appends `inventory_movements` atomically.

## 24. E2E Tests
- `TEST-041` (Frontend): Client Owner inspects evidence photo and approves return/refund in `/portal/returns/[id]`.
- `TEST-042` (E2E): Delivered order -> Return requested -> Client approved -> Received & restocked -> Refund approved & executed.

## 25. Acceptance Criteria
- Request/approval/execution distinct; refund capped at eligible unless override perm; maker-checker enforced; restock & adjustments audited.

## 26. Dependencies on Other Modules
- `MOD-004` (Orders), `MOD-006` (Courier), `MOD-008` (Stock restock), `MOD-011` (Client portal approvals).

## 27. External Integration Dependencies
- Private R2 object storage for evidence photos; manual payout proof in v1 (automatic MFS payout optional future).

## 28. Definition of Done
- `DB-079`–`084` migrated with RLS, maker-checker & stock tests `TEST-037`–`042` passing, `UI-031`/`032`/`067` complete.
