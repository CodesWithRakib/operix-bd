# MOD-013 (`M13`) — Operix Finance & Subscription Accounting

**Execution Phase:** `PHASE-16` | **Requirements:** `REQ-073`–`REQ-078` | **Database Tables:** `DB-039`–`DB-046`

---

## 1. Module Purpose
Manages Operix BD's internal corporate accounting and SaaS subscription billing: client invoices (immutable once issued), credit/debit adjustments, Bangladesh payment gateway & manual MFS reconciliation, operating expenses with maker-checker approval, employee salary/payroll records, and MRR/collection/profitability analytics.

## 2. Business Objectives
- Ensure financial audit integrity (issued invoices are immutable; zero silent edits or double-counted payments).
- Keep Operix service revenue 100% separate from seller COD parcel collections (`courier_settlements`).

## 3. Actors & Permissions
- `FINANCE_MANAGER`, `PLATFORM_OWNER`: `PERM-079`, `PERM-081`–`089` (with maker-checker enforcing two distinct actors on expense approval and credit notes).
- `PLATFORM_ADMIN`: Read-only finance overview (`PERM-081`, `084`).
- `CLIENT_OWNER`, `CLIENT_FINANCE_VIEWER`: `PERM-081` (own tenant invoices), `PERM-084` (own payments), initiate gateway pay (`API-128`).

## 4. Functional Requirements
- `REQ-073`: Draft/Issue invoice lifecycle (`invoices`, `invoice_items`) enforcing database/service immutability once `ISSUED` and generating PDF artifacts (`pdf_object_key`); corrections strictly via `financial_adjustments`.
- `REQ-074`: Gateway checkout via SSLCommerz (plus optional bKash/Nagad adapters) with mandatory server-to-server validation (`val_id`) and idempotent `payments` insertion.
- `REQ-075`: Manual MFS/bank payment proof upload and Finance Manager reconciliation (`API-130`).
- `REQ-076`: Operix operating `expenses` categorized by `expense_categories` & `vendors` with optional `allocated_tenant_id` and maker-checker approval (`created_by <> approved_by`).
- `REQ-077`: Monthly `salary_records` (`base`, `bonus`, `deduction`, computed `net_pay_minor`) strictly `PLATFORM_INTERNAL`.
- `REQ-078`: Compute MRR, net collection rate, receivables aging (`0-15d`, `16-30d`, `30+d`), cash flow, and per-client gross contribution (`MOD-012`).

## 5. Detailed User Stories
- As a **Finance Manager**, when a client disputes an overage charge on an issued invoice, I issue a formal Credit Note (`financial_adjustments`) approved by the Platform Owner rather than editing the issued invoice row.
- As a **Client Owner**, I click "Pay Invoice" inside `/portal/invoices`, pay via bKash inside SSLCommerz, and wait while the backend validates the IPN server-to-server before marking my invoice `PAID`.

## 6. Complete User Workflows
1. **Recurring Billing Scheduler (`subscription-billing`):** Daily cron finds `subscriptions` due within billing lead window -> generates idempotent `DRAFT`/`ISSUED` invoice (`OPX-INV-YYYYMM-XXXX`) from subscription base + add-ons + previous period overages -> generates PDF -> stores in R2 -> triggers `billing.invoice_issued` email/in-app notification.
2. **Gateway Payment Validation (`API-128` -> `API-129`):**
   - `API-128`: Creates `payments` (`PENDING`) with unique `provider_reference = tran_id` -> calls SSLCommerz session API -> returns `GatewayPageURL`.
   - `API-129` (IPN Webhook) or redirect verify: NEVER trusts browser query parameters -> calls SSLCommerz Order Validation API (`val_id`) -> verifies `status IN ('VALID', 'VALIDATED')` and `currency === 'BDT'` and `amountMinor === expected` -> inside transaction locks invoice (`FOR UPDATE`), sets payment `VALIDATED`, increments `invoices.amount_paid_minor`, sets `PAID` if `amount_paid_minor >= total_minor` (or `PARTIALLY_PAID`), reactivates `GRACE`/`SUSPENDED` subscription if paid in full, logs audit.

## 7. Frontend Pages & Components
- `UI-018` `/app/subscriptions/invoices` / `/app/finance/invoices`, `UI-019` `/app/subscriptions/payments` / `/app/finance/payments`, `UI-049`–`052` `/app/finance/{overview,expenses,payroll,profitability}`, `UI-070` `/portal/invoices`.

## 8. Backend Modules & Services
- `modules/finance/`: `invoices.controller.ts`, `invoices.service.ts`, `payments.controller.ts`, `payments.service.ts`, `expenses.service.ts`, `payroll.service.ts`, `billing-scheduler.processor.ts`.
- `integrations/payments/`: `SslcommerzAdapter`, `BkashAdapter`, `NagadAdapter`, `ManualPaymentAdapter`.

## 9. Database Entities & Relationships
- `DB-039` `invoices`, `DB-040` `invoice_items`, `DB-041` `payments`, `DB-042` `financial_adjustments`, `DB-043` `expense_categories`, `DB-044` `vendors`, `DB-045` `expenses`, `DB-046` `salary_records`.

## 10. API Endpoints
`API-125`–`API-132`.

## 11. Request DTOs
- `CreateInvoiceDto`, `CreateAdjustmentDto`, `InitiatePaymentDto`, `ReconcileManualPaymentDto`, `CreateExpenseDto`, `CreateSalaryRecordDto`.

## 12. Response DTOs
- `InvoiceDto` (includes `items[]`, `adjustments[]`, `payments[]`, signed `pdfDownloadUrl`), `FinanceOverviewDto` (`mrrMinor`, `receivablesMinor`, `collectedThisMonthMinor`, `expensesThisMonthMinor`).

## 13. Validation Rules
- All amounts integer BDT poysha (`>= 0`).
- `invoices` once `status !== 'DRAFT'` reject `PATCH` / line-item mutation with `422 INVALID_STATE_TRANSITION`.
- Maker-checker enforced on `financial_adjustments` and `expenses` (`created_by <> approved_by`).

## 14. Business Rules
- Replayed payment IPN (`UQ(provider, provider_reference)`) returns `200` idempotently without double-crediting `amount_paid_minor`.
- Merchandise COD money (`courier_settlements`) is NEVER included in `invoices`, `payments`, or Operix `MRR`.
- VAT/Tax rate configurable per tenant/plan; consult BD VAT counsel before production `tax_minor` defaults.

## 15. State Transitions
- **Invoice:** `DRAFT` -> `ISSUED` -> `PARTIALLY_PAID` | `PAID` | `OVERDUE` -> `PAID` | `VOIDED` (only via authorized adjustment/void reason before payment).
- **Payment:** `PENDING` -> `VALIDATED` | `FAILED` | `CANCELLED` | `UNKNOWN` -> `VALIDATED` (after gateway query) | `REFUNDED`.
- **Expense:** `DRAFT` -> `SUBMITTED` -> `APPROVED` | `REJECTED`; `APPROVED` -> `PAID`.

## 16. Error & Edge Cases
- SSLCommerz Order Validation API returns network timeout -> mark payment `UNKNOWN` and enqueue reconciliation poll (`payment.reconcile`); do NOT mark invoice `PAID`.
- Amount mismatch between IPN and invoice (`paid < expected`) -> record `PARTIALLY_PAID` or reject mismatch into `security_events` if gateway reports tampered `amount`.

## 17. Loading, Empty, Success & Failure UI States
- Prominent "ISSUED — Immutable" lock badge on issued invoices; red discrepancy alert if payment verification returns `UNKNOWN` or partial; clear separation label (`Operix SaaS Billing`).

## 18. Notifications & Events
- `billing.invoice_issued`, `billing.payment_received`, `billing.invoice_overdue`, `billing.grace_ending`.

## 19. Background Jobs
- `subscription-billing` (`billing.generate_renewals`, `billing.check_grace`, `payment.reconcile`).

## 20. Security & Tenant-Isolation Requirements
- `expenses`, `expense_categories`, `vendors`, and `salary_records` are `PLATFORM_INTERNAL` (`403` to all client roles). `invoices` & `payments` use PostgreSQL RLS so Tenant A cannot see Tenant B invoices. Gateway secrets stored in Secret Manager.

## 21. Audit Logging Requirements
- Audited: `finance.invoice_created`, `finance.invoice_issued`, `finance.adjustment_created`, `finance.payment_initiated`, `finance.payment_validated`, `finance.payment_reconciled`, `finance.expense_changed`, `finance.payroll_saved`.

## 22. Unit Tests
- `TEST-073` (Unit): Invoice immutability guard blocks line-item changes on `ISSUED` invoices; adjustment math computes balance accurately.
- `TEST-074` (Unit): Payroll net calculation & maker-checker actor inequality check.

## 23. Integration Tests
- `TEST-075` (Integration): Duplicate SSLCommerz IPN callback credits `invoices.amount_paid_minor` exactly once (`idempotent`).
- `TEST-076` (Integration): Client user attempting `GET /expenses` or `GET /payroll` receives `403 PERMISSION_DENIED`.

## 24. E2E Tests
- `TEST-077` (Frontend): Finance Manager reconciles manual bKash transfer proof and downloads immutable Invoice PDF.
- `TEST-078` (E2E): Subscription renewal generates invoice -> Client pays via mocked SSLCommerz -> Server-to-server validation succeeds -> Invoice `PAID` -> MRR updates.

## 25. Acceptance Criteria
- Issued invoices immutable; webhook idempotent; COD excluded from Operix revenue; explicit period/currency; view/create/approve/reconcile permissions separated.

## 26. Dependencies on Other Modules
- `MOD-002` (Subscriptions/usage), `MOD-009` (Employees for payroll), `MOD-011` (Client Portal invoices), `MOD-015` (Billing alerts).

## 27. External Integration Dependencies
- SSLCommerz (`REQUIRES_COMMERCIAL_AGREEMENT` for live; Sandbox open); Manual MFS/Bank `READY_TO_IMPLEMENT`.

## 28. Definition of Done
- `DB-039`–`046` migrated, SSLCommerz adapter + server-to-server validator + manual fallback tested, `UI-018`/`019`/`049`–`052`/`070` done, `TEST-073`–`078` passing.
