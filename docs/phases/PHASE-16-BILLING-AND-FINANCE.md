# PHASE-16 — Billing, Subscription Accounting & Operix Finance

### A. Phase Overview
- **Objective:** Implement `MOD-013` (Operix Finance & Subscription Accounting): immutable issued invoices, credit/debit adjustments, Bangladesh subscription payment gateway integration (SSLCommerz primary + optional bKash/Nagad + manual MFS/bank reconciliation), recurring billing & grace/suspension scheduler, Operix expenses with maker-checker approval, employee salary/payroll records, and client contribution profitability (`UI-052`).
- **Business Value:** Automates Operix's recurring BDT revenue collection, eliminates invoice tampering/double-credit bugs, and tracks exact gross contribution per client.
- **Scope:** `DB-039`–`DB-046`; `API-125`–`API-132`; `UI-018`–`019`, `UI-049`–`052`, `UI-070`.
- **Dependencies:** `PHASE-04`, `PHASE-13`, `PHASE-15`.
- **Expected Deliverables:** Immutable invoice engine + PDF generator, SSLCommerz server-to-server validation + manual reconciliation, recurring billing & grace scheduler, expenses/payroll CRUD, and profitability dashboard.
- **Estimated Complexity:** High (Financial immutability, payment idempotency, maker-checker).
- **External Blockers:** Live SSLCommerz / bKash / Nagad checkout requires Operix corporate trade license & merchant KYC (`REQUIRES_COMMERCIAL_AGREEMENT`); **SSLCommerz Sandbox** and **Manual Bank/bKash/Nagad Proof Reconciliation** work immediately!

### B. Exact Implementation Scope
- **Must Be Implemented:** `invoices` (draft -> immutable `ISSUED` + PDF in R2), `invoice_items`, `financial_adjustments` (`created_by <> approved_by`), `payments` (`UQ(provider, provider_reference)`), `SslcommerzAdapter` (V4 session init + IPN + mandatory server-to-server Order Validation API), optional `BkashAdapter`/`NagadAdapter` behind feature flags, manual bank/MFS proof upload & reconciliation (`API-130`), `subscription-billing` BullMQ daily renewal & grace-to-suspend scheduler, `expenses`/`vendors`/`expense_categories` with maker-checker, `salary_records`, and MRR/Cash-flow/Client Contribution reports.
- **Must NOT Be Implemented:** Co-mingling seller parcel COD settlements (`DB-078`) with Operix subscription revenue; treating browser redirect query params as proof of payment.
- **Reuses:** `SubscriptionsModule`, `EmployeesService`, `StorageService`, `ReportsModule`, `OutboxService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-17` (Client Portal Invoices & Pay flow), `PHASE-23` (First live billing cycle verification).

### C. Backend Tasks
1. Implement `FinanceModule`:
   - `InvoicesService`: creates `DRAFT` invoices, computes BDT poysha totals (`subtotal - discount + tax`), `issue()` transitions atomically to `ISSUED`, renders PDF to R2 (`pdf_object_key`), and blocks any subsequent line-item edits (`422 INVALID_STATE_TRANSITION`).
   - `AdjustmentsService`: records `CREDIT_NOTE`/`DEBIT_NOTE`/`WAIVER` enforcing `created_by <> approved_by`.
   - `PaymentsService`: `initiateGatewayPayment()` generates unique `tran_id`; `handleIpnWebhook()` **always calls SSLCommerz Order Validation API** server-to-server (`val_id`), checks exact `amount_minor` & `currency === 'BDT'`, locks invoice `FOR UPDATE`, credits `amount_paid_minor`, sets `PAID` and restores `GRACE`/`SUSPENDED` subscription if paid in full, handles timeouts as `UNKNOWN` (`payment.reconcile`).
   - `ExpensesService` & `PayrollService`: strictly `@AllowPlatformOnly()`, maker-checker on expense approval (`DB` check constraint `created_by <> approved_by`), server-computed `net_pay_minor`.
   - `BillingSchedulerProcessor`: daily job generates renewal invoices ahead of `current_period_end` (idempotent per period), transitions overdue subscriptions `ACTIVE -> PAST_DUE -> GRACE -> SUSPENDED` after `grace_ends_at`.

### D. Frontend Tasks
1. Build `UI-018` (`/app/finance/invoices` & `/app/subscriptions/invoices`) with Issue confirmation, PDF download, and Credit/Debit Note Modal.
2. Build `UI-019` (`/app/finance/payments`) with SSLCommerz/MFS status + Manual Transfer Proof Reconciliation Drawer.
3. Build `UI-049` (`/app/finance/overview` MRR/Receivables), `UI-050` (`/app/finance/expenses`), `UI-051` (`/app/finance/payroll`), `UI-052` (`/app/finance/profitability` strictly showing SaaS revenue vs allocated staff/expense cost).
4. Wire `UI-070` (`/portal/invoices`) **"Pay Invoice Now"** & manual proof upload for clients.

### E. Database Tasks
1. **Migration `0016_finance_and_billing.sql`:** Create `DB-039`–`DB-046` with RLS on `invoices`, `invoice_items`, `payments`, `financial_adjustments`, and `PLATFORM_INTERNAL` protection on `DB-043`–`046` (`expenses`, `vendors`, `salary_records`). Enforce `CHK(created_by <> approved_by)` on `financial_adjustments`.

### F. Integration Tasks
- **Ready to Implement:** Manual Bank/MFS proof workflow, SSLCommerz V4 Sandbox integration + WireMock test fixtures.
- **Requires Commercial Agreement (`INTEGRATION-TRACKER.md`):** Live SSLCommerz store credentials / bKash / Nagad KYC + Nagad static IP whitelisting.

### G. Testing Tasks
- **Unit (`TEST-073`, `074`):** Invoice immutability guard; credit note balance calculation; payroll net pay formula; maker-checker actor check.
- **Integration (`TEST-075`, `076`):**
  - Duplicate SSLCommerz IPN callback credits invoice `amount_paid_minor` exactly once.
  - Forged/mismatched `val_id` amount rejected and logged in `security_events`.
  - Client user calling `GET /expenses` or `GET /payroll` receives `403`.
  - `SUSPENDED` subscription still permits `POST /invoices/:id/pay` so client can self-cure!
- **Frontend & E2E (`TEST-077`, `078`):** Renewal cron -> Invoice issued -> Client initiates mocked SSLCommerz -> Server validation succeeds -> Invoice `PAID` -> MRR & Client Contribution updated.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  modules/finance/{finance.module.ts, invoices.controller.ts, invoices.service.ts, payments.controller.ts, payments.service.ts, expenses.service.ts, payroll.service.ts, billing-scheduler.processor.ts}
  integrations/payments/{payment-gateway.interface.ts, sslcommerz.adapter.ts, bkash.adapter.ts, nagad.adapter.ts, manual.adapter.ts}
apps/web/src/features/finance/{api/*, components/*}
```

### I. Acceptance Criteria
1. Issued invoices immutable; corrections via adjustments only.
2. Payment webhooks verified server-to-server and idempotent.
3. Seller COD collections never mixed into Operix MRR/revenue.

### J. Definition of Done
- [ ] `DB-039`–`046` migrated cleanly with RLS & check constraints.
- [ ] `API-125`–`132` implemented & Swagger documented.
- [ ] SSLCommerz Sandbox + server-to-server validation + manual fallback tested.
- [ ] `UI-018`–`019`, `UI-049`–`052`, `UI-070` complete (`bn`/`en`, all 5 UI states).
- [ ] `TEST-073`–`078` passing.

### K. Handoff to `PHASE-17`
- **Available:** Complete invoicing, subscription payments, and PDF artifacts.
- **Must Remain Stable:** `invoices` & `payments` schemas, `SUSPENDED` self-cure payment rule.
- **Next Prerequisites:** Client Portal shell, approvals hub, and Client Support Tickets (`PHASE-17`).
