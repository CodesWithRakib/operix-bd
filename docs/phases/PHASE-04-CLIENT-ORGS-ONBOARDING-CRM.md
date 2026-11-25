# PHASE-04 — Client Organizations, Onboarding, CRM & Team Permissions

### A. Phase Overview
- **Objective:** Deliver `MOD-001` (Client CRM & Sales Pipeline), `MOD-002` (Client Onboarding, Service Agreements, Plans & Subscription Entitlements), `MOD-014` (Sales & Marketing Operations base), plus tenant membership (`tenant_members`), explicit Operix staff-to-client assignment (`staff_client_assignments`), and `TenantMembershipGuard` + `EntitlementGuard`.
- **Business Value:** Enables Operix to onboard prospects, convert `WON` leads into isolated client tenants, assign dedicated/pooled staff safely, and enforce subscription quotas server-side.
- **Scope:** `DB-008`, `DB-016`, `DB-021`–`DB-038`; `API-014`–`API-040`; `UI-007`–`UI-017`, `UI-053`–`UI-054`, `UI-069`.
- **Dependencies:** `PHASE-03`.
- **Expected Deliverables:** End-to-end Lead -> WON -> Client Tenant -> Checklist -> Agreement -> Active Tenant + Staff Assignment + Plan Entitlement enforcement.
- **Estimated Complexity:** High.
- **External Blockers:** None (illustrative seed plans editable in UI; commercial validation tracked in `DEC-B03`).

### B. Exact Implementation Scope
- **Must Be Implemented:** CRM pipeline (`leads`, `lead_activities`, `proposals`, `contracts`), BD phone duplicate warning, atomic lead conversion, `campaigns`/`referrals`, `plans`/`plan_features`/`subscriptions`/`usage_records`, `client_profiles`, `client_onboarding_checklists` & activation gate, `service_agreements`, `tenant_members` & `staff_client_assignments`, `TenantMembershipGuard` & `EntitlementGuard`.
- **Must NOT Be Implemented:** Full payment gateway integration (`PHASE-16`), customer CRM & messaging (`PHASE-05`–`07`), Client Portal operational dashboards (`PHASE-17`).
- **Reuses:** `TenantDbService`, `AuthModule` (`user_invitations`), `AccessControlModule`, `AuditService`, `OutboxService`.
- **Later Phases Depending on This Phase:** `PHASE-05`–`PHASE-23` (every tenant-scoped module depends on `TenantMembershipGuard` & `EntitlementGuard`!).

### C. Backend Tasks
1. Implement `TenantMembershipGuard`: resolves `X-Tenant-Id` (or `:tenantId`), verifies user has `ACTIVE` `tenant_members` OR `is_active = true` `staff_client_assignments` (`starts_at <= NOW() AND (ends_at IS NULL OR ends_at > NOW())`), binds verified `TenantContext` to request.
2. Implement `CrmModule`: lead CRUD with `ASSIGNED`/`OWN` Sales Agent scope, BD phone normalization + duplicate match warning, `lead_activities`, `proposals`, `contracts`, and atomic idempotent `LeadConversionService.convert()`.
3. Implement `ClientsModule`: `client_profiles`, `tenant_settings`, `tenant_business_hours`, `tenant_holidays`, `client_onboarding_checklists` (blocking `ACTIVE` until mandatory items + `service_agreements` accepted), `tenant_members` invitation (restricting portal invites strictly to `CLIENT_*` roles), and `staff_client_assignments`.
4. Implement `SubscriptionsModule`: `plans`, `plan_features`, `subscriptions`, `UsageMeteringService` (`usage_records` unique per source), and global `EntitlementGuard` (`@RequireEntitlement()`).
5. Implement `MarketingModule`: `campaigns`, `campaign_leads`, `referrals`.

### D. Frontend Tasks
1. Build Staff CRM pages: `UI-007` (`/app/crm/leads`), `UI-008` (`/app/crm/leads/[id]` + Convert Modal), `UI-009` (`/app/crm/pipeline` Kanban), `UI-010` (`/app/crm/proposals`), `UI-011` (`/app/crm/contracts`).
2. Build Client & Subscription pages: `UI-012` (`/app/clients`), `UI-013` (`/app/clients/[id]` + Tenant Switcher integration), `UI-014` (`/app/clients/[id]/onboarding`), `UI-016` (`/app/subscriptions/plans`), `UI-017` (`/app/subscriptions`).
3. Build Marketing pages (`UI-053`–`054`) and initial Portal Team Invite page (`UI-069` `/portal/team`) & Agreement Acceptance view.

### E. Database Tasks
1. **Migration `0004_crm_onboarding_subscriptions.sql`:** Create `DB-008`, `DB-016`, `DB-021`–`DB-038` with RLS on all `TENANT_SCOPED` tables (`DB-008`, `DB-026`–`029`, `DB-033`, `DB-036`–`038`) and strict isolation for `PLATFORM_INTERNAL` tables (`DB-016`, `DB-021`–`025`, `DB-030`–`032`).
2. Seed `lead_sources` and illustrative editable `plans` (Starter/Growth/Business).

### F. Integration Tasks
- **Ready to Implement:** Local email invitations via Mailpit.

### G. Testing Tasks
- **Unit (`TEST-001`, `002`, `007`, `008`, `050`, `061`):** Phone normalization & duplicate warning; lead stage transitions; onboarding gate blocker; quota math; portal invite blocks `PLATFORM_*` roles.
- **Integration (`TEST-003`, `004`, `009`, `010`, `052`):**
  - Sales Agent A blocked from Lead owned by Agent B (`403`).
  - Client user blocked from `/crm/*` & `/marketing/*` (`403`).
  - Staff assigned only to Tenant A blocked from Tenant B (`403 TENANT_SCOPE_VIOLATION`).
  - Lead conversion rollback on failure + idempotency on repeat; `EntitlementGuard` blocks `SUSPENDED` tenant.
- **Frontend & E2E (`TEST-005`, `006`, `011`, `012`):** Full Lead -> Proposal -> WON -> Convert -> Invite Client Owner -> Complete Checklist -> Activate Tenant E2E.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  common/guards/{tenant-membership.guard.ts, entitlement.guard.ts}
  modules/{crm,clients,subscriptions,marketing}/
apps/web/src/features/{crm,clients,subscriptions,marketing}/
```

### I. Acceptance Criteria
1. All `MOD-001`, `MOD-002`, and `MOD-014` features pass `TEST-001`–`012`.
2. Staff-to-client assignment and portal member scoping prevent cross-tenant access.
3. No client portal user can view `PLATFORM_INTERNAL` CRM or campaign data.

### J. Definition of Done
- [ ] `DB-008`, `DB-016`, `DB-021`–`038` migrated with RLS.
- [ ] `TenantMembershipGuard` & `EntitlementGuard` active on tenant routes.
- [ ] `API-014`–`040` documented in Swagger.
- [ ] `UI-007`–`017`, `053`–`054`, `069` complete in `bn`/`en`.
- [ ] Tests `TEST-001`–`012`, `050`, `052`, `061` passing.

### K. Handoff to `PHASE-05`
- **Available:** Active isolated tenants, `TenantMembershipGuard`, `EntitlementGuard`, `UsageMeteringService`, staff tenant switcher.
- **Must Remain Stable:** `X-Tenant-Id` verification flow, `staff_client_assignments` contract, `subscriptions` lifecycle states.
- **Next Prerequisites:** At least 2 seeded synthetic active tenants (`Tenant A`, `Tenant B`) for customer & inbox isolation testing.
