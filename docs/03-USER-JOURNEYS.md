# 03 — User Journeys & Workflow Specifications

**Module Cross-References:** `MOD-001`–`MOD-020` | **E2E Traceability:** `TEST-006`, `012`, `018`, `024`, `030`, `036`, `042`, `054`, `060`, `066`, `078`, `095`, `108`

---

## 1. Lead to Active Client (`MOD-001`, `MOD-002`, `TEST-006`, `TEST-012`)
1. Sales Agent (`SALES_AGENT`) creates prospect lead (`UI-007`, `API-015`).
2. System normalizes BD phone (`+8801XXXXXXXXX`) and social handle, flagging duplicate leads without silent merges (`REQ-002`).
3. Agent records niche, estimated monthly orders, source/campaign (`MOD-014`), logs discovery/demo (`API-019`), and issues Proposal v1 (`API-022`).
4. Seller signs commercial contract (`API-023`); lead moves to `WON`.
5. Platform Admin / Owner converts `WON` lead (`API-020`, idempotent transaction) creating isolated `tenant`, `client_profile`, `client_onboarding_checklist`, `subscription`, and `CLIENT_OWNER` invitation.
6. Client Owner accepts invite (`UI-005`), logs into `/portal`, accepts Service Agreement (`API-034`), configures business hours & BD holidays (`API-031`), and connects official channels (`UI-074`).
7. Operations Manager verifies mandatory onboarding items (`UI-014`) and activates service (`tenants.status = 'ACTIVE'`, `API-033`), assigning operations staff via `staff_client_assignments` (`API-111`).

**Exceptions:** Duplicate phone/page warning, rejected proposal, incomplete checklist blocks activation (`422`), Meta App Review `PENDING_APPROVAL` (Website Chat usable immediately).

---

## 2. Channel Connection (`MOD-003`, `PHASE-07`/`08`)
1. Client Owner opens `/portal/settings/channels` (`UI-074`) or Ops Admin opens `/app/clients/[id]/channels` (`UI-015`).
2. Selects Facebook Messenger, Instagram Messaging, WhatsApp Business (Embedded Signup), or Website Live Chat.
3. Completes official OAuth / Embedded Signup flow (`API-042`, `API-043`) — **never shares social passwords**.
4. Backend verifies signed Redis state nonce, encrypts tokens in `channel_credentials` (`AES-256-GCM`), binds `(channel, external_account_id)` uniquely to `tenant_id`, and subscribes Meta webhooks (`/{id}/subscribed_apps`).
5. Connection stores `ACTIVE` (or `PENDING_APPROVAL` / `EXPIRED` with actionable setup steps).

---

## 3. Inbound Message to Agent Response (`MOD-003`, `TEST-015`–`018`)
1. Provider delivers signed webhook to `POST /webhooks/:provider/events` (`API-046`).
2. Backend preserves raw body bytes, verifies `X-Hub-Signature-256` (`crypto.timingSafeEqual`), deduplicates in `webhook_events`, returns `200` `< 1s`, and enqueues `webhook-ingestion`.
3. Worker resolves `tenant_id` solely from `channel_connections`, normalizes `customer` + `customer_identities` + `conversation` + `messages`, starts SLA clock (`MOD-010`), and broadcasts `inbox.message.received` via Socket.IO.
4. Assigned Operations Executive (`staff_client_assignments` verified) opens thread (`UI-023`), sees masked/permitted customer context, internal notes (strictly excluded from portal), and 24h Meta window countdown.
5. Executive sends reply (`API-063`) -> backend validates `ACTIVE` connection and 24h/`HUMAN_AGENT`/WA template rules -> persists `QUEUED` + `outbox_events` -> BullMQ sends -> updates `SENT`/`DELIVERED`/`READ` or `FAILED`/`UNKNOWN`.

---

## 4. Conversation to Order (`MOD-004`, `MOD-008`, `TEST-023`–`024`)
1. Agent opens Inbox Quick-Order drawer (`UI-023`), selects customer and active product variants (`MOD-008`).
2. Enters BD recipient phone (`01XXXXXXXXX`), district/area/address, and delivery charge in BDT (e.g., `BDT 70` = `7000` poysha).
3. Submitting sends `Idempotency-Key` (`API-079`); backend locks variant rows `FOR UPDATE`, reserves stock (`ORDER_RESERVE`), calculates totals server-side in integer minor units, snapshots line items & address, sets `PENDING_VERIFICATION` (for COD) or `CONFIRMED`, and emits `ORDER_SUMMARY` card back into thread.

---

## 5. COD Verification (`MOD-005`, `TEST-025`–`030`)
1. `PENDING_VERIFICATION` order enters `/app/operations/verification` (`UI-028`) with explainable `advisory_risk_flags` (never labeled "fraud").
2. Executive reviews client-approved script and places manual verification call (voice recording disabled by default).
3. Logs outcome (`API-089`): `CONFIRMED` moves order -> `READY_TO_SHIP`; `CALLBACK_REQUESTED` schedules delayed BullMQ reminder; `NO_ANSWER`/`BUSY` reaching `cod_max_attempts` escalates to Team Lead; `CANCEL_REQUESTED` initiates approval-aware cancellation (`API-084`).

---

## 6. Courier Booking & Tracking (`MOD-006`, `TEST-031`–`036`)
1. `READY_TO_SHIP` orders appear on `/app/operations/courier` (`UI-029`).
2. Staff selects provider (Steadfast, Pathao, RedX, Paperfly, or Manual Courier) and runs single booking (`API-095`) or preflight bulk booking (`API-096`).
3. Distributed lock + `idempotency_key` prevent duplicate bookings; provider timeout sets `UNKNOWN` (`reconciliation_required = true`) requiring `API-098` reconciliation (`status_by_invoice`) before retry.
4. Tracking webhooks (`API-153`) & polling sync `shipment_events` and update `orders.status` (`IN_TRANSIT`, `DELIVERED`, `FAILED_DELIVERY`, `RETURNED`).
5. Seller COD payouts are reconciled in `courier_settlements` (`API-100`), cleanly separated from Operix SaaS billing.

---

## 7. Return, Refund & Exchange (`MOD-007`, `TEST-037`–`042`)
1. Staff or Client logs return request (`API-102`) with item quantities and customer photo evidence (private R2 signed URL).
2. Authorized approver / Client Owner (`UI-061` / `UI-067`) reviews eligibility and approves/rejects (`API-104`).
3. Reverse pickup runs via courier/manual -> physical receipt inspects condition and optionally restocks items (`API-105`, `RETURN_RESTOCK`).
4. Server computes `eligibleAmountMinor` (`0` for unpaid RTO) -> Maker-checker enforces distinct approver (`API-107`, `PERM-059`) + executor (`PERM-060`) before recording payout reference, OR creates linked replacement order (`API-108`).

---

## 8. Employee Shift, Handover & Offboarding (`MOD-009`, `TEST-051`–`054`)
1. Staff clocks in (`UI-038`), works assigned client inbox/tasks within `staff_client_assignments`.
2. At shift close, opens Handover modal (`UI-037`, `API-113`), enters notes, and reassigns unresolved callbacks/chats to Team Lead or next shift.
3. On employee termination (`API-110`), all active sessions & refresh tokens revoke immediately (`401` on next request) and orphaned open tasks surface for reassignment.

---

## 9. QA Review & Coaching (`MOD-010`, `TEST-055`–`060`)
1. Sampling job picks completed conversation/order/call -> QA Reviewer opens split-screen immutable source view (`UI-041`).
2. Scores criteria against pinned `qa_checklists` version without ability to mutate source records (`403` on source edit).
3. Below-threshold review automatically spawns coaching/rework task (`MOD-009`) requiring employee acknowledgment (`API-120`).

---

## 10. Client Portal Monthly Review & Approvals (`MOD-011`, `MOD-019`, `TEST-061`–`066`, `TEST-114`)
1. Client Owner reviews KPIs, quota meters, courier deliveries, and pending approvals in `/portal/dashboard` & `/portal/approvals`.
2. Exports timezone-accurate (`Asia/Dhaka`) XLSX report via async signed R2 link (`API-123`, `API-124`).
3. Inspects invoice (`UI-070`), initiates payment (`API-128`), or submits Support Ticket (`UI-071`, `API-140`) and post-resolution CSAT rating.

---

## 11. Subscription Renewal & Finance Reconciliation (`MOD-013`, `TEST-073`–`078`)
1. Daily billing cron (`subscription-billing`) issues immutable renewal invoice + R2 PDF (`API-126`).
2. Client pays via SSLCommerz or uploads manual bKash/bank transfer proof.
3. Gateway IPN validates **server-to-server** (`val_id` Order Validation API, `API-129`) idempotently before marking `PAID` and restoring any `GRACE`/`SUSPENDED` subscription.
4. Any post-issue invoice discrepancy uses maker-checker Credit/Debit Note (`API-127`).

---

## 12. AI-Assisted Reply (`MOD-016`, `MOD-017`, `TEST-092`–`095`)
1. Executive opens Inbox thread for an AI-opted-in tenant (`tenant_settings.ai_enabled = true`) and clicks "Suggest AI Reply" (`API-068`).
2. `PiiRedactorService` strips buyer phone/email/address, fetches top published `TENANT_SHARED` KB snippets (`MOD-017`), and invokes `AiProvider` (15s timeout).
3. Draft inserts into composer clearly tagged `"AI-Generated — Review Before Sending"`; agent edits and sends manually. On AI provider failure, manual workflow continues unaffected.

---

## 13. Exception & Safety Principles
- `UNKNOWN` provider outcome is never displayed as `SUCCESS`; requires reconciliation (`API-098`, `API-129`).
- Internal staff notes (`internal_notes`, `support_messages.is_internal_note`, `order_notes.is_client_visible=false`) are never exposed to clients or buyers.
- Zero cross-tenant search; zero autonomous AI financial/messaging execution.
