# MOD-002 (`M02`) — Client Onboarding & Subscription

**Execution Phase:** `PHASE-04` (Plans/Checklist/Entitlements) & `PHASE-16` (Billing Sync) | **Requirements:** `REQ-007`–`REQ-012` | **Database Tables:** `DB-007`–`DB-011`, `DB-026`–`DB-029`, `DB-034`–`DB-038`

---

## 1. Module Purpose
Manages seller tenant configuration, structured service onboarding checklists, legal service agreements, subscription plans/quotas, server-side entitlement enforcement, and append-only usage metering.

## 2. Business Objectives
- Prevent under-prepared client launches (missing policies, channels, or catalog) from degrading SLA quality.
- Enforce plan limits (orders, conversations, COD calls, feature flags) consistently without rewriting historical bills.

## 3. Actors & Permissions
- `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `OPERATIONS_MANAGER`: `PERM-019`–`PERM-023` (`clients.*`), `PERM-024`–`PERM-027` (`subscriptions.*`).
- `FINANCE_MANAGER`: `PERM-025`, `PERM-026`, `PERM-027`.
- `CLIENT_OWNER`, `CLIENT_MANAGER`: `PERM-019`, `PERM-021` (own profile/hours), `PERM-025` (read usage), `PERM-077` (accept service agreement).

## 4. Functional Requirements
- `REQ-007`: Client profile, escalation contacts, policies, business hours (`7 days`), and Bangladesh holiday calendar (`DB-011`).
- `REQ-008`: Onboarding checklist blocking transition from `PENDING_SETUP` to `ACTIVE` while any `is_required = true` item is incomplete.
- `REQ-009`: Immutable versioned `service_agreements` recording `accepted_by_user_id`, `terms_hash`, IP, and UTC timestamp.
- `REQ-010`: Configurable `plans`, `plan_features`, `subscriptions` (`DRAFT`..`EXPIRED`), grace period, suspension, cancellation.
- `REQ-011`: Append-only `usage_records` keyed uniquely per `(tenant_id, metric_key, source_entity_type, source_entity_id)` plus quota warning alerts (`80%`, `100%`).
- `REQ-012`: Real-time `EntitlementGuard` checking plan features & active/trial/grace subscription status server-side.

## 5. Detailed User Stories
- As an **Operations Manager**, I review a new seller's onboarding checklist and click "Activate Client" only once channel connection, catalog seed, courier setup, and service agreement are verified.
- As a **Client Owner**, I accept Service Agreement v1.0 inside `/portal` and configure Saturday–Thursday 10:00–22:00 BST service hours plus Eid holidays.
- As a **Platform Owner**, I upgrade a client from Starter (150 orders/mo) to Growth (300 orders/mo) effective next cycle or immediately without altering last month's issued invoice.

## 6. Complete User Workflows
1. **Onboarding Completion (`API-032`, `API-033`):** Onboarding lead marks checklist items (`agreement_signed`, `channel_connected`, `catalog_seeded`, `policies_confirmed`, `courier_configured`, `staff_trained`) complete -> clicks "Activate Service" -> backend checks all `is_required = true` rows have `is_completed = true` and `service_agreements` has accepted record -> updates `tenants.status = 'ACTIVE'`, `checklist.status = 'COMPLETED'`, logs audit `clients.activated`.
2. **Usage Metering & Entitlement Check:** When an Order (`MOD-004`), Conversation (`MOD-003`), or COD Verification Call (`MOD-005`) is recorded, `UsageMeteringService.recordUsage()` inserts idempotently into `usage_records` -> compares current billing period sum against `plans.included_*_quota` -> emits `subscription.quota_warning` at 80%/100% -> enforces hard block or overage flag per plan policy.

## 7. Frontend Pages & Components
- `UI-012` `/app/clients`, `UI-013` `/app/clients/[id]`, `UI-014` `/app/clients/[id]/onboarding`
- `UI-016` `/app/subscriptions/plans`, `UI-017` `/app/subscriptions`
- `UI-070` `/portal/subscription`, `UI-073`–`075` `/portal/settings/{business,business-hours}`

## 8. Backend Modules & Services
- `apps/api/src/modules/clients/` (`clients.service.ts`, `onboarding.service.ts`, `agreements.service.ts`)
- `apps/api/src/modules/subscriptions/` (`plans.service.ts`, `subscriptions.service.ts`, `usage-metering.service.ts`, `entitlement.guard.ts`)

## 9. Database Entities & Relationships
- `DB-007` `tenants`, `DB-009` `tenant_settings`, `DB-010` `tenant_business_hours`, `DB-011` `tenant_holidays`, `DB-026` `client_profiles`, `DB-027` `client_onboarding_checklists`, `DB-028` `client_onboarding_items`, `DB-029` `service_agreements`, `DB-034` `plans`, `DB-035` `plan_features`, `DB-036` `subscriptions`, `DB-037` `subscription_items`, `DB-038` `usage_records`.

## 10. API Endpoints
`API-026`–`API-039`.

## 11. Request DTOs
- `UpdateClientProfileDto`, `UpdateTenantSettingsDto`, `PutBusinessHoursDto`, `CompleteOnboardingItemDto`, `AcceptAgreementDto`, `CreatePlanDto`, `UpdateSubscriptionDto`, `SuspendSubscriptionDto`.

## 12. Response DTOs
- `ClientDetailDto`, `OnboardingChecklistDto` (`{ completedCount, requiredRemainingCount, canActivate, items[] }`), `SubscriptionUsageDto` (`{ planName, status, periodStart, periodEnd, quotas: { ordersUsed, ordersLimit, convosUsed, convosLimit, callsUsed, callsLimit } }`).

## 13. Validation Rules
- `openTime < closeTime` when `isOpen === true`. All prices/quotas `>= 0` integers. Terms acceptance requires non-empty `termsHash` matching active agreement document SHA-256.

## 14. Business Rules
- Plan upgrades/downgrades apply to active/future cycles cleanly and NEVER mutate issued `invoices` (`MOD-013`).
- `SUSPENDED` tenants allow read-only Portal invoice payment (`API-128`) so clients can settle overdue invoices and restore service, while blocking outbound messaging and new order creation.

## 15. State Transitions
- **Tenant:** `PENDING_SETUP` -> `ACTIVE` -> `GRACE` -> `SUSPENDED` -> `ACTIVE` (restored) | `OFFBOARDED`.
- **Subscription:** `DRAFT` -> `PENDING_PAYMENT` | `TRIAL` -> `ACTIVE` -> `PAST_DUE` -> `GRACE` -> `SUSPENDED` | `CANCELLED` | `EXPIRED`.

## 16. Error & Edge Cases
- Attempting `POST /clients/:id/onboarding/complete` with missing required items -> `422 VALIDATION_ERROR` listing exact incomplete `item_key`s.
- Duplicate usage record for same `source_entity_id` -> silently ignored via unique constraint (`ON CONFLICT DO NOTHING`) preventing double-counting on job retries.

## 17. Loading, Empty, Success & Failure UI States
- Progress bars on `/portal/subscription` show `80%` amber warning and `100%` rose alert; Onboarding page disables Activate CTA with explicit tooltip listing blockers; loading skeletons on settings forms.

## 18. Notifications & Events
- `subscription.trial_ending`, `subscription.quota_80`, `subscription.quota_100`, `subscription.past_due`, `subscription.suspended`, `clients.activated`.

## 19. Background Jobs
- `subscription-billing` daily repeatable job transitions `ACTIVE` -> `PAST_DUE` -> `GRACE` -> `SUSPENDED` based on unpaid invoices past `grace_ends_at`.

## 20. Security & Tenant-Isolation Requirements
- All `DB-008`–`011`, `DB-026`–`029`, `DB-036`–`038` protected by PostgreSQL RLS; client users can never edit `plans` or force-activate their own suspended subscription.

## 21. Audit Logging Requirements
- Audited: `clients.created`, `clients.profile_updated`, `clients.settings_updated`, `clients.agreement_accepted`, `clients.activated`, `clients.suspended`, `subscriptions.updated`, `subscriptions.state_changed`.

## 22. Unit Tests
- `TEST-007` (Unit): Onboarding completion blocker rejects activation if any `is_required = true` item or agreement is missing.
- `TEST-008` (Unit): Subscription state machine & quota percentage threshold calculations.

## 23. Integration Tests
- `TEST-009` (Integration): `UsageMeteringService` uniqueness prevents double-counting when same order event is retried.
- `TEST-010` (Integration): `EntitlementGuard` blocks order creation when tenant subscription is `SUSPENDED` (`403 SUBSCRIPTION_LIMIT_EXCEEDED`).

## 24. E2E Tests
- `TEST-011` (Frontend): Client Owner configures business hours & accepts service agreement in `/portal`.
- `TEST-012` (E2E): Provision tenant -> complete checklist -> activate -> record usage -> suspend/restore flow.

## 25. Acceptance Criteria
- Server enforces entitlements; usage append-only and idempotent; plan changes never alter historical invoices; onboarding gate cannot be bypassed.

## 26. Dependencies on Other Modules
- Preceded by `MOD-001`, `MOD-018`; consumed by `MOD-003`–`008`, `MOD-011`, `MOD-013`.

## 27. External Integration Dependencies
- Email notification (`MOD-015`) for alerts; Payment gateways (`MOD-013`) for self-service renewal.

## 28. Definition of Done
- Schema `DB-026`–`029`, `DB-034`–`038` migrated with RLS, `EntitlementGuard` wired globally, UI `UI-012`–`017` + `UI-070`, tests `TEST-007`–`012` green.
