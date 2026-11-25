# MOD-014 (`M14`) — Sales & Marketing Operations

**Execution Phase:** `PHASE-04` (Core CRM/Campaigns/Referrals) & `PHASE-15` (CAC Analytics) | **Requirements:** `REQ-079`–`REQ-084` | **Database Tables:** `DB-030`–`DB-032`, `DB-022`, `DB-023`, `DB-024`, `DB-113`

---

## 1. Module Purpose
Connects Operix BD's B2B acquisition campaigns, referral partner attribution, sales follow-up sequences, demo scheduling, CAC reporting, renewal pipeline, and explicit client testimonial/logo consent governance into the CRM engine (`MOD-001`).

## 2. Business Objectives
- Measure true acquisition ROI and Customer Acquisition Cost (CAC) across Facebook ads, referrals, and outbound sales.
- Protect client privacy and brand rights by strictly requiring recorded consent before publishing testimonials or logos.

## 3. Actors & Permissions
- `SALES_AGENT`: `PERM-090` (read/link leads), `PERM-012`–`014`, `PERM-018` (`OWN`/`ASSIGNED`).
- `PLATFORM_OWNER`, `PLATFORM_ADMIN`: Full `PERM-090` (`marketing.campaigns.manage`).
- `FINANCE_MANAGER`, `OPERATIONS_MANAGER`: Read-only access to CAC & renewal pipeline forecasts (`PERM-079`, `PERM-012`).

## 4. Functional Requirements
- `REQ-079`: Manage acquisition `campaigns` (budget, spend in BDT minor units, UTM tags) and link leads (`campaign_leads`).
- `REQ-080`: Schedule demos and automated follow-up task sequences for leads (`lead_activities`).
- `REQ-081`: Track `referrals` (referrer tenant/partner -> `referred_lead_id`, reward eligibility & payout status).
- `REQ-082`: Calculate conversion funnel and CAC (`total_campaign_spend / won_converted_clients`), explicitly flagging unattributed leads instead of fabricating UTM data.
- `REQ-083`: Surface upcoming subscription renewal pipeline (30/15/7 days before `current_period_end`) and churn reasons.
- `REQ-084`: Record explicit `consent_records` (`consent_type = 'TESTIMONIAL'`) before marking any client logo/quote publishable.

## 5. Detailed User Stories
- As a **Sales Agent**, I log a prospect referred by an existing happy client (`Dhaka Style Hub`) so when the prospect converts and completes first payment, the referrer's reward becomes `ELIGIBLE`.
- As a **Platform Owner**, I inspect Campaign CAC report and see `"12 Leads (UTM Unknown)"` clearly labeled alongside `"FB Lead Ad Nov: CAC BDT 3,200"`.

## 6. Complete User Workflows
1. **Campaign Attribution & CAC (`API-024`, `API-122`):** Marketing admin creates campaign with `budgetMinor` & `spendMinor` -> Sales links inbound lead via `campaign_leads` -> analytics computes `CAC = spendMinor / convertedLeadsCount` (handling `convertedLeadsCount === 0` safely as `null` / `"N/A"`, never divide-by-zero!).
2. **Testimonial Consent (`API-152`):** Before publishing any seller testimonial/logo on website/decks, authorized staff uploads/links signed permission in `consent_records` (`subjectType = 'CLIENT'`, `consentType = 'TESTIMONIAL'`, `granted = true`).

## 7. Frontend Pages & Components
- `UI-053` `/app/marketing/campaigns`, `UI-054` `/app/marketing/referrals`, plus renewal pipeline widget on `/app/crm/pipeline` (`UI-009`).

## 8. Backend Modules & Services
- `modules/marketing/`: `marketing.controller.ts`, `campaigns.service.ts`, `referrals.service.ts`, `cac-analytics.service.ts`.

## 9. Database Entities & Relationships
- `DB-030` `campaigns`, `DB-031` `campaign_leads`, `DB-032` `referrals`, `DB-113` `consent_records`.

## 10. API Endpoints
`API-024`, `API-025`, `API-152`.

## 11. Request DTOs
- `CreateCampaignDto`, `CreateReferralDto`, `RecordConsentDto`.

## 12. Response DTOs
- `CampaignMetricsDto` (`{ id, name, spendMinor, leadsCount, convertedCount, cacMinor: number | null, unattributedLeadsWarning }`), `ReferralDto`.

## 13. Validation Rules
- `campaigns.endsAt >= startsAt`; `budgetMinor >= 0`, `spendMinor >= 0`.
- `referrals` unique per `referred_lead_id` (`UQ`).

## 14. Business Rules
- Strictly `PLATFORM_INTERNAL` (`ADR-014`); Sales Agents CANNOT browse client end-customers (`customers` table) — blocked by `PermissionGuard` & `@AllowPlatformOnly()` boundaries.
- Missing campaign attribution is surfaced explicitly as `Unattributed`, never estimated/guessed as organic/paid.

## 15. State Transitions
- **Campaign:** `PLANNED` -> `ACTIVE` -> `PAUSED` -> `COMPLETED`.
- **Referral Reward:** `PENDING` -> `ELIGIBLE` (triggered when `referred_lead.converted_tenant_id` pays first invoice) -> `PAID` | `VOID`.

## 16. Error & Edge Cases
- Zero conversions on a campaign -> `cacMinor: null` (UI displays `"— (0 conversions)"`, no `Infinity`/`NaN`).
- Testimonial consent revoked (`revoked_at` set) -> UI flags asset as `"Do Not Publish"`.

## 17. Loading, Empty, Success & Failure UI States
- Skeleton tables; empty state CTA `"Create First Acquisition Campaign"`; attribution disclaimer note when unattributed leads exist.

## 18. Notifications & Events
- `marketing.referral_eligible` notifies Sales Agent & Finance Manager when referred client pays first invoice.

## 19. Background Jobs
- Follow-up sequence reminder check runs via `notifications` / CRM scheduler.

## 20. Security & Tenant-Isolation Requirements
- Client portal users blocked (`403`) from `/marketing/*`; Sales Agents have zero access to tenant `customers` or `orders` PII.

## 21. Audit Logging Requirements
- Audited: `marketing.campaign_saved`, `marketing.referral_saved`, `security.consent_recorded`.

## 22. Unit Tests
- `TEST-079` (Unit): `CacAnalyticsService` handles zero conversions without `NaN`/`Infinity` and separates unattributed leads cleanly.
- `TEST-080` (Unit): Consent status resolver respects `revoked_at` over earlier grants.

## 23. Integration Tests
- `TEST-081` (Integration): Sales Agent token receives `403 PERMISSION_DENIED` when querying client customer list (`GET /customers`).
- `TEST-082` (Integration): Referred lead conversion + invoice paid transitions referral reward `PENDING -> ELIGIBLE`.

## 24. E2E Tests
- `TEST-083` (Frontend): Campaigns table displays BDT spend, conversions, and CAC cleanly in `UI-053`.
- `TEST-084` (E2E): Create campaign -> link lead -> convert -> pay invoice -> verify CAC & referral eligibility.

## 25. Acceptance Criteria
- Testimonial consent recorded prior to publish; missing attribution labeled honestly; Sales Agents blocked from unnecessary client customer PII.

## 26. Dependencies on Other Modules
- `MOD-001` (Leads), `MOD-002` (Renewals), `MOD-013` (Paid invoice trigger for referrals), `MOD-018` (Consent ledger).

## 27. External Integration Dependencies
- None required in v1 (manual campaign spend entry; no ad-buying API integration per `01-PRD` §3).

## 28. Definition of Done
- `DB-030`–`032`, `DB-113` migrated, Sales isolation test `TEST-081` & CAC tests `TEST-079`–`084` passing, `UI-053`/`054` built.
