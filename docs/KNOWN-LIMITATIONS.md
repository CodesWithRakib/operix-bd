# Known Limitations, External Blockers & Deferred Scope

This register ensures engineering teams, coding agents, and stakeholders never mistake external provider dependencies or intentionally deferred v1 boundaries for completed capabilities.

---

## 1. External Approvals & Commercial Prerequisites (Tracked in `INTEGRATION-TRACKER.md`)

| Item | Affected Modules / Phases | Impact Until Resolved | Built-in Operational Workaround |
|---|---|---|---|
| **Meta App Review & Business Verification** | `MOD-003` (`PHASE-07`) | Live public Messenger, Instagram, and `HUMAN_AGENT` 7-day replies only work for App Admins/Developers/Testers in Development Mode. | Website Live Chat (`apps/widget`, `PHASE-08`) works immediately without Meta approval; Meta Dev Mode verified with test accounts. |
| **WhatsApp Embedded Signup & Template Approval** | `MOD-003`, `MOD-015` (`PHASE-07`, `19`) | Seller WhatsApp onboarding & outbound utility notifications outside 24h blocked until WABA + templates are Meta-approved. | Sandbox test number for staging; Email + In-App alerts active. |
| **Bangladesh Courier Merchant Credentials** | `MOD-006` (`PHASE-11`) | Live Pathao/Steadfast/RedX booking requires pilot client's API keys/OAuth tokens; Paperfly requires WINGS commercial agreement & PDF spec. | Built-in `MANUAL` Courier Adapter lets staff record consignment IDs and update tracking manually on day 1. |
| **SSLCommerz / bKash / Nagad Live Merchant KYC** | `MOD-013` (`PHASE-16`) | Automated online SaaS subscription checkout awaits trade license & PGW approval (Nagad also requires static IP whitelisting). | SSLCommerz Sandbox tested in CI/staging; built-in Manual bKash/Nagad/Bank transfer proof reconciliation active on day 1. |
| **BTRC A2P SMS Sender ID Registration** | `MOD-015` (`PHASE-19`) | Sending automated customer/client SMS in Bangladesh is legally & carrier-restricted without a BTRC-approved aggregator + Masking Sender ID. | SMS disabled behind `sms_enabled = false` feature flag; Email, In-App, and Web Push operate immediately. |
| **Bangladesh Legal & Tax Counsel Review** | `MOD-018`, `MOD-013` (`PHASE-20`, `22`) | Exact PDPA 2026 (Act No. 63) retention schedules, DPA wording, VAT treatment on SaaS invoices, and call-recording rules require lawyer sign-off. | Safe defaults (`24-month` active message retention configurable, `7-year` immutable financial retention, voice recording `false`). |

---

## 2. Explicit v1 Scope Boundaries (Deferred to v1.1+)

- **No Public Storefront / Marketplace:** Sellers bring orders from social channels/existing websites (`01-PRD` §3).
- **No Cloud Telephony / VoIP Dialer or Audio Recording:** `MOD-005` uses manual phone call outcome logging in v1 (`DEC-B07`).
- **No Full Warehouse WMS / FIFO/LIFO Accounting:** `MOD-008` covers variants, stock counts, thresholds, and movement ledger only.
- **No Automated MFS Consumer Refund Payouts:** `MOD-007` tracks maker-checker refund approval and records verified payout transaction references manually.
- **No Automated Ad Buying:** `MOD-014` tracks campaign budgets, UTMs, referrals, and CAC without Meta/Google Ads bidding APIs.
- **No Autonomous AI Actions:** `MOD-016` AI never sends customer messages or approves refunds/cancellations without human action (`ADR-009`).

---

## 3. Unvalidated Assumptions Pending Pilot Data (`PHASE-23`)

- Starter/Growth/Business illustrative package prices (BDT 9,500 / 14,500 / 22,000) and quotas (`150 / 300 / 500` orders).
- Average conversations/orders handled per Operations Executive shift.
- Expected Bangladesh courier delivery success & RTO reduction percentages.
