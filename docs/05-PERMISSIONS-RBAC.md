# 05 — Permissions & RBAC Specification

**Status:** Canonical Authorization Blueprint (`PERM-001`–`PERM-105`)  
**Fixes Audit Gap `AUD-C03`:** Standardizes all 13 human roles + 2 system identities across PRD, RBAC Matrix, API guards, and UI routes.

---

## 1. 8-Step Server-Side Authorization Pipeline

Every protected request runs through this deterministic backend evaluation:
1. **Authentication:** Valid non-revoked JWT + active `user_sessions` check (`JwtAuthGuard`).
2. **MFA Enforcement:** Privileged roles (`PLATFORM_OWNER`, `PLATFORM_ADMIN`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER`) or tenants with `require_mfa_for_members = true` MUST have `session.mfa_verified === true`.
3. **Tenant Context Resolution:** Active `tenantId` resolved from `X-Tenant-Id` / route `:tenantId` and verified against `tenant_members` (`ACTIVE` client member) OR `staff_client_assignments` (`is_active = true` Operix staff), unless endpoint is explicitly `@AllowPlatformOnly()`.
4. **Resource Ownership Check:** Database query executes inside PostgreSQL RLS `TenantDbService.withTenant(tenantId, ...)` verifying record belongs to resolved tenant.
5. **Permission Key Check:** User's resolved role permissions must include required `PERM-xxx` key (`PermissionGuard`).
6. **Resource Scope Check:** Service layer enforces `GLOBAL` / `TENANT` / `TEAM` / `ASSIGNED` / `OWN` filter on records (e.g., `ASSIGNED` user cannot read/mutate records assigned to another executive).
7. **Subscription Entitlement Check:** Active/Trial/Grace subscription permits feature/quota (`EntitlementGuard`).
8. **Maker-Checker & Approval Policy Check:** Sensitive mutations (refund execution, high-value cancel, financial adjustment, data deletion) verify distinct approver (`created_by <> approved_by`) and `client_approvals` state.

**Deny by default.** Frontend menu visibility is strictly UX convenience, never security.

---

## 2. Canonical Roles (13 Human Roles + 2 System Identities)

### Platform / Operix Roles (`role_category = 'PLATFORM'`)
1. `PLATFORM_OWNER`
2. `PLATFORM_ADMIN`
3. `OPERATIONS_MANAGER`
4. `TEAM_LEAD`
5. `OPERATIONS_EXECUTIVE`
6. `QA_REVIEWER`
7. `FINANCE_MANAGER`
8. `SALES_AGENT`
9. `SUPPORT_AGENT`

### Client Seller Roles (`role_category = 'CLIENT'`)
10. `CLIENT_OWNER`
11. `CLIENT_MANAGER`
12. `CLIENT_STAFF`
13. `CLIENT_FINANCE_VIEWER`

### System Identities
14. `SYSTEM_WORKER` (BullMQ background workers under validated tenant payload)
15. `INTEGRATION_SERVICE` (Signature-verified inbound webhook pipeline)

---

## 3. Complete Permission Key Catalogue (`PERM-001` – `PERM-105`)

| ID | Permission Key | Module | Description |
|---|---|---|---|
| `PERM-001` | `platform.dashboard.read` | `MOD-020` | View platform overview and global telemetry |
| `PERM-002` | `platform.settings.manage` | `MOD-020` | Manage global settings and maintenance mode |
| `PERM-003` | `platform.users.read` | `MOD-020` | List/inspect platform and client user accounts |
| `PERM-004` | `platform.users.manage` | `MOD-020` | Create, suspend, reset MFA, assign platform roles |
| `PERM-005` | `platform.tenants.read` | `MOD-020` | View all tenant statuses and metadata |
| `PERM-006` | `platform.tenants.manage` | `MOD-020` | Provision, suspend, or offboard tenants |
| `PERM-007` | `platform.integrations.manage` | `MOD-020` | Configure global provider apps and inspect webhooks |
| `PERM-008` | `platform.jobs.read` | `MOD-020` | Inspect BullMQ queue depths and `job_failures` |
| `PERM-009` | `platform.jobs.retry` | `MOD-020` | Retry/replay dead-lettered jobs or webhook events |
| `PERM-010` | `platform.feature_flags.manage` | `MOD-020` | Toggle global and per-tenant feature flags |
| `PERM-011` | `platform.backups.read` | `MOD-020` | View automated backup & restore drill logs |
| `PERM-012` | `crm.leads.read` | `MOD-001` | View seller prospect leads within scope |
| `PERM-013` | `crm.leads.create` | `MOD-001` | Create new prospect leads |
| `PERM-014` | `crm.leads.update` | `MOD-001` | Edit lead fields, stages, and log activities |
| `PERM-015` | `crm.leads.assign` | `MOD-001` | Assign/reassign leads to sales agents |
| `PERM-016` | `crm.leads.convert` | `MOD-001` | Convert `WON` lead to tenant + client profile |
| `PERM-017` | `crm.leads.archive` | `MOD-001` | Soft-delete/archive disqualified leads |
| `PERM-018` | `crm.proposals.manage` | `MOD-001` | Create/send proposals and upload contracts |
| `PERM-019` | `clients.read` | `MOD-002` | View assigned/permitted client profiles |
| `PERM-020` | `clients.create` | `MOD-002` | Manually provision a client tenant |
| `PERM-021` | `clients.update` | `MOD-002` | Update client business profile, hours, settings |
| `PERM-022` | `clients.suspend` | `MOD-002` | Suspend client operations (reason required) |
| `PERM-023` | `clients.onboarding.manage` | `MOD-002` | Verify onboarding checklist and activate client |
| `PERM-024` | `subscriptions.plans.manage` | `MOD-002` | Create/update subscription plans & quotas |
| `PERM-025` | `subscriptions.read` | `MOD-002` | View tenant subscription, quotas, usage |
| `PERM-026` | `subscriptions.manage` | `MOD-002` | Create/upgrade/renew tenant subscriptions |
| `PERM-027` | `subscriptions.suspend` | `MOD-002` | Suspend/waive grace period on subscription |
| `PERM-028` | `channels.read` | `MOD-003` | View connected channels and health status |
| `PERM-029` | `channels.manage` | `MOD-003` | Authorize OAuth/Embedded Signup or disconnect channels |
| `PERM-030` | `customers.read` | `MOD-003`/`004` | View customer profiles (PII masked unless granted unmasked) |
| `PERM-031` | `customers.pii.unmasked` | `MOD-018` | View unmasked customer phone, email, and address |
| `PERM-032` | `customers.create` | `MOD-003`/`004` | Create customer records |
| `PERM-033` | `customers.update` | `MOD-003`/`004` | Edit or merge duplicate customer profiles |
| `PERM-034` | `customers.export` | `MOD-003`/`018` | Request/download customer list exports |
| `PERM-035` | `inbox.conversations.read` | `MOD-003` | Read conversations within scope |
| `PERM-036` | `inbox.conversations.assign` | `MOD-003` | Assign/reassign conversations to agents/teams |
| `PERM-037` | `inbox.conversations.resolve` | `MOD-003` | Resolve, reopen, archive, or tag spam |
| `PERM-038` | `inbox.messages.send` | `MOD-003` | Send customer-facing messages & attachments |
| `PERM-039` | `inbox.internal_notes.read` | `MOD-003` | Read internal staff notes (never client roles by default) |
| `PERM-040` | `inbox.internal_notes.create` | `MOD-003` | Create internal staff notes on threads |
| `PERM-041` | `inbox.saved_replies.manage` | `MOD-003` | Create/edit tenant saved replies |
| `PERM-042` | `orders.read` | `MOD-004` | View orders within scope |
| `PERM-043` | `orders.create` | `MOD-004` | Create manual/inbox/imported orders |
| `PERM-044` | `orders.update` | `MOD-004` | Edit draft/pending orders and non-financial notes |
| `PERM-045` | `orders.cancel.request` | `MOD-004` | Request order cancellation |
| `PERM-046` | `orders.cancel.approve` | `MOD-004` | Approve cancellation of confirmed/high-value orders |
| `PERM-047` | `orders.export` | `MOD-004` | Export order datasets |
| `PERM-048` | `verification.tasks.read` | `MOD-005` | View COD verification queue and attempts |
| `PERM-049` | `verification.attempts.create` | `MOD-005` | Log call attempts, outcomes, and schedule callbacks |
| `PERM-050` | `verification.tasks.assign` | `MOD-005` | Assign verification tasks or override escalation |
| `PERM-051` | `courier.accounts.manage` | `MOD-006` | Configure courier provider credentials & pickup stores |
| `PERM-052` | `courier.shipments.read` | `MOD-006` | View shipments and tracking timelines |
| `PERM-053` | `courier.shipments.book` | `MOD-006` | Book single or bulk courier shipments |
| `PERM-054` | `courier.shipments.cancel` | `MOD-006` | Cancel shipment pre-dispatch / request post-dispatch cancel |
| `PERM-055` | `courier.settlements.reconcile` | `MOD-006` | Record and reconcile courier COD payout settlements |
| `PERM-056` | `returns.read` | `MOD-007` | View return/exchange requests and evidence |
| `PERM-057` | `returns.create` | `MOD-007` | Create return/exchange requests and upload evidence |
| `PERM-058` | `returns.approve` | `MOD-007` | Approve/reject return requests and record inspection |
| `PERM-059` | `refunds.approve` | `MOD-007` | Approve refund calculation/override |
| `PERM-060` | `refunds.execute` | `MOD-007` | Execute/record final refund payout (maker-checker) |
| `PERM-061` | `catalog.products.read` | `MOD-008` | View products, variants, and stock counts |
| `PERM-062` | `catalog.products.cost_read` | `MOD-008` | View sensitive product cost prices |
| `PERM-063` | `catalog.products.manage` | `MOD-008` | Create/edit/import/export products and categories |
| `PERM-064` | `catalog.inventory.adjust` | `MOD-008` | Perform reasoned stock adjustments |
| `PERM-065` | `workforce.employees.read` | `MOD-009` | View employee profiles, teams, and client assignments |
| `PERM-066` | `workforce.employees.manage` | `MOD-009` | Invite, assign clients, suspend, terminate employees |
| `PERM-067` | `workforce.shifts.manage` | `MOD-009` | Manage shifts, attendance corrections, and leave approvals |
| `PERM-068` | `tasks.read` | `MOD-009` | View tasks within scope |
| `PERM-069` | `tasks.create` | `MOD-009` | Create operational tasks |
| `PERM-070` | `tasks.assign` | `MOD-009` | Assign/reassign tasks across staff |
| `PERM-071` | `tasks.complete` | `MOD-009` | Update status and complete assigned tasks |
| `PERM-072` | `qa.templates.manage` | `MOD-010` | Create and publish versioned QA checklists |
| `PERM-073` | `qa.reviews.read` | `MOD-010` | View QA review scores and feedback |
| `PERM-074` | `qa.reviews.create` | `MOD-010` | Score conversations/orders/calls and trigger rework |
| `PERM-075` | `sla.policies.manage` | `MOD-010` | Configure SLA targets, holidays, and overrides |
| `PERM-076` | `portal.members.manage` | `MOD-011` | Invite/manage client team members and roles |
| `PERM-077` | `portal.approvals.decide` | `MOD-011` | Approve/reject `client_approvals` requests |
| `PERM-078` | `reports.operations.read` | `MOD-012` | View operational, courier, SLA, and QA reports |
| `PERM-079` | `reports.finance.read` | `MOD-012`/`013` | View revenue, MRR, and client profitability reports |
| `PERM-080` | `reports.export` | `MOD-012` | Trigger async report exports |
| `PERM-081` | `billing.invoices.read` | `MOD-013` | View subscription invoices and PDFs |
| `PERM-082` | `billing.invoices.create` | `MOD-013` | Create draft invoices |
| `PERM-083` | `billing.invoices.issue` | `MOD-013` | Issue immutable invoices and create adjustments |
| `PERM-084` | `billing.payments.read` | `MOD-013` | View payment transactions |
| `PERM-085` | `billing.payments.reconcile` | `MOD-013` | Reconcile manual/gateway subscription payments |
| `PERM-086` | `finance.expenses.read` | `MOD-013` | View Operix expenses and vendors |
| `PERM-087` | `finance.expenses.create` | `MOD-013` | Submit Operix expenses |
| `PERM-088` | `finance.expenses.approve` | `MOD-013` | Approve Operix expenses (maker-checker) |
| `PERM-089` | `finance.payroll.manage` | `MOD-013` | Manage employee salary records |
| `PERM-090` | `marketing.campaigns.manage` | `MOD-014` | Manage campaigns, referrals, testimonial consent |
| `PERM-091` | `notifications.read` | `MOD-015` | View own notifications and manage preferences |
| `PERM-092` | `notifications.templates.manage` | `MOD-015` | Manage localized notification templates |
| `PERM-093` | `automation.workflows.read` | `MOD-016` | View automation workflows and run logs |
| `PERM-094` | `automation.workflows.manage` | `MOD-016` | Create/activate workflow versions and configure AI |
| `PERM-095` | `automation.runs.retry` | `MOD-016` | Retry failed workflow runs |
| `PERM-096` | `knowledge.articles.read` | `MOD-017` | Search/read permitted knowledge articles & SOPs |
| `PERM-097` | `knowledge.articles.manage` | `MOD-017` | Author, publish, and retire SOP/knowledge articles |
| `PERM-098` | `security.audit.read` | `MOD-018` | Query append-only audit and security event logs |
| `PERM-099` | `security.sessions.revoke` | `MOD-018` | Revoke active user sessions |
| `PERM-100` | `security.data_requests.request` | `MOD-018` | Initiate customer/tenant data export or deletion |
| `PERM-101` | `security.data_requests.approve` | `MOD-018` | Approve data export/deletion execution (maker-checker) |
| `PERM-102` | `security.api_keys.manage` | `MOD-018` | Issue and revoke API keys |
| `PERM-103` | `support.tickets.read` | `MOD-019` | Read support tickets within scope |
| `PERM-104` | `support.tickets.reply` | `MOD-019` | Create tickets and post client-visible messages |
| `PERM-105` | `support.tickets.manage` | `MOD-019` | Assign, escalate, post internal notes, resolve tickets |

---

## 4. Complete Default Role Matrix (All 13 Human Roles)

Legend: `G` = Global scope, `T` = Tenant scope (assigned tenants for staff / own tenant for client), `TM` = Team scope, `A` = Assigned scope, `O` = Own records only, `R` = Read-only within scope, `---` = Denied.

| Functional Area | Owner | Plat. Admin | Ops Mgr | Team Lead | Ops Exec | QA Rev | Finance Mgr | Sales Agent | Support Agent | Client Owner | Client Mgr | Client Staff | Client Fin. |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Platform Ops (`MOD-020`) | `G` | `G` (no owner delete) | `---` | `---` | `---` | `---` | `---` | `---` | `---` | `---` | `---` | `---` | `---` |
| CRM / Leads (`MOD-001`) | `G` | `G` | `R` | `---` | `---` | `---` | `---` | `A/O` | `---` | `---` | `---` | `---` | `---` |
| Onboarding (`MOD-002`) | `G` | `G` | `T` | `---` | `---` | `---` | `R` | `A` | `R` | `T (view)` | `T (view)` | `---` | `---` |
| Subscriptions (`MOD-002`) | `G` | `G` | `R` | `---` | `---` | `---` | `G` | `R` | `R` | `T (read/pay)` | `T (read)` | `---` | `T (read)` |
| Inbox (`MOD-003`) | `G` | `G` | `T` | `TM` | `A` | `R (T)` | `---` | `---` | `---` | `T (R, no notes)` | `T (R, no notes)` | `---` | `---` |
| Channels (`MOD-003`) | `G` | `G` | `T (R)` | `---` | `---` | `---` | `---` | `---` | `---` | `T` | `T (R)` | `---` | `---` |
| Orders (`MOD-004`) | `G` | `G` | `T` | `TM` | `A` | `R (T)` | `R (T)` | `---` | `R (T)` | `T` | `T` | `A/O` | `R (T)` |
| COD Calling (`MOD-005`) | `G` | `G` | `T` | `TM` | `A` | `R (T)` | `---` | `---` | `---` | `R (T)` | `R (T)` | `R (T)` | `---` |
| Courier (`MOD-006`) | `G` | `G` | `T` | `TM` | `A` | `R (T)` | `R (T)` | `---` | `---` | `T` | `T` | `R (T)` | `R (T)` |
| Returns/Refunds (`MOD-007`) | `G` | `G` | `T` | `TM` | `A (req)` | `R (T)` | `G (exec)` | `---` | `---` | `T (approve)` | `T (req)` | `R (T)` | `R (T)` |
| Catalogue/Stock (`MOD-008`) | `G` | `G` | `T` | `R (T)` | `R (T)` | `---` | `R (T)` | `---` | `---` | `T` | `T` | `A/O` | `R (T)` |
| Workforce (`MOD-009`) | `G` | `G` | `G/T` | `TM` | `O` | `O` | `R` | `O` | `O` | `T (members)` | `---` | `---` | `---` |
| QA / SLA (`MOD-010`) | `G` | `G` | `T` | `TM` | `O (ack)` | `T` | `---` | `---` | `---` | `R (T)` | `R (T)` | `---` | `---` |
| Reports (`MOD-012`) | `G` | `G` | `T` | `TM (R)` | `O (R)` | `T (QA)` | `G (Fin)` | `O (Sales)` | `---` | `T (Ops)` | `T (Ops)` | `---` | `T (Fin)` |
| Operix Finance (`MOD-013`) | `G` | `R` | `---` | `---` | `---` | `---` | `G` | `---` | `---` | `T (inv/pay)` | `---` | `---` | `T (inv/pay)` |
| Marketing Ops (`MOD-014`) | `G` | `G` | `R` | `---` | `---` | `---` | `R` | `G/O` | `---` | `---` | `---` | `---` | `---` |
| Automation/AI (`MOD-016`) | `G` | `G` | `T` | `R (T)` | `---` | `---` | `---` | `---` | `---` | `T (AI opt-in)` | `R (T)` | `---` | `---` |
| Knowledge (`MOD-017`) | `G` | `G` | `G/T` | `T` | `R + ack` | `T` | `R` | `R` | `R` | `T (shared)` | `T (shared)` | `R (shared)` | `---` |
| Security/Audit (`MOD-018`) | `G` | `G` | `R (T)` | `---` | `---` | `R` | `R` | `---` | `---` | `T (own audit)` | `---` | `---` | `---` |
| Support Tickets (`MOD-019`) | `G` | `G` | `T` | `A` | `O` | `---` | `O` | `O` | `T` | `T` | `T` | `O` | `O` |

---

## 5. Maker-Checker Controls

Enforced at service + DB constraint level where applicable (`created_by <> approved_by`):
- `refunds.execute` cannot run without prior distinct `refunds.approve` (plus `client_approvals` when above tenant threshold).
- `financial_adjustments` (`CREDIT_NOTE` / `WAIVER`) require `created_by <> approved_by`.
- `expenses` approval (`finance.expenses.approve`) requires `created_by <> approved_by`.
- `data_requests` (`EXPORT` / `DELETION`) require `requested_by <> approved_by`.
- `orders.cancel.approve` above `cancel_client_approval_threshold_minor` requires distinct client or manager approval.
