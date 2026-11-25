# 07 — UI Routes & Navigation Tree

**Detailed Screen Specs (`UI-001`–`UI-086`):** [SCREEN-SPECIFICATIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/SCREEN-SPECIFICATIONS.md)  
**Design System & Engineering Standards:** [FRONTEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/FRONTEND-ARCHITECTURE.md)

> *Fixes Audit Issues `AUD-C03` & `AUD-C05`: deduplicates `/app/crm/pipeline`, adds Customer CRM, Client Portal Approvals/New Order/Return Detail/Ticket Detail/Notifications, Platform Plans/Audit Logs, and complete navigation rules for all 13 human roles.*

---

## 1. Application Surfaces

1. **Authentication Surface:** `/login`, `/forgot-password`, `/reset-password`, `/mfa/verify`, `/invite/accept`
2. **Staff Workspace (`/app`):** Internal multi-client operations workspace (`app.operixbd.com/app/...`)
3. **Client Portal (`/portal`):** Single-tenant seller self-service portal (`portal.operixbd.com/portal/...`)
4. **Platform Administration (`/platform`):** Global system governance (`app.operixbd.com/platform/...`)
5. **Website Chat Widget (`apps/widget`):** Embeddable shadow-DOM script (`WIDGET-001`)

---

## 2. Canonical Route Tree

```text
# Authentication
/login
/forgot-password
/reset-password
/mfa/verify
/invite/accept

# Staff Workspace (/app)
/app/dashboard
/app/crm/leads
/app/crm/leads/[id]
/app/crm/pipeline
/app/crm/proposals
/app/crm/contracts
/app/clients
/app/clients/[id]
/app/clients/[id]/onboarding
/app/clients/[id]/channels
/app/subscriptions/plans
/app/subscriptions
/app/subscriptions/invoices
/app/subscriptions/payments
/app/inbox/all
/app/inbox/assigned
/app/inbox/unassigned
/app/inbox/[conversationId]
/app/operations/customers
/app/operations/customers/[id]
/app/operations/orders
/app/operations/orders/[id]
/app/operations/verification
/app/operations/courier
/app/operations/shipments/[id]
/app/operations/returns
/app/operations/returns/[id]
/app/operations/products
/app/operations/inventory
/app/workforce/employees
/app/workforce/teams
/app/workforce/shifts
/app/workforce/attendance
/app/workforce/tasks
/app/quality/reviews
/app/quality/reviews/[id]
/app/quality/sla
/app/quality/reports
/app/reports/operations
/app/reports/orders
/app/reports/courier
/app/reports/staff
/app/reports/clients
/app/finance/overview
/app/finance/invoices
/app/finance/payments
/app/finance/expenses
/app/finance/payroll
/app/finance/profitability
/app/marketing/campaigns
/app/marketing/referrals
/app/automation/workflows
/app/automation/workflows/[id]
/app/automation/runs
/app/knowledge/articles
/app/knowledge/articles/[id]
/app/knowledge/categories
/app/support/tickets
/app/support/tickets/[id]
/app/notifications
/app/settings/profile
/app/settings/security
/app/settings/roles
/app/settings/permissions
/app/settings/integrations
/app/settings/templates
/app/settings/audit-logs

# Client Portal (/portal)
/portal/dashboard
/portal/approvals
/portal/inbox
/portal/inbox/[conversationId]
/portal/orders
/portal/orders/new
/portal/orders/[id]
/portal/customers
/portal/products
/portal/courier
/portal/returns
/portal/returns/[id]
/portal/reports
/portal/team
/portal/subscription
/portal/invoices
/portal/tickets
/portal/tickets/[id]
/portal/notifications
/portal/settings/business
/portal/settings/channels
/portal/settings/business-hours
/portal/settings/notifications

# Platform Administration (/platform)
/platform/overview
/platform/users
/platform/tenants
/platform/plans
/platform/integrations
/platform/jobs
/platform/webhooks
/platform/feature-flags
/platform/backups
/platform/security-events
/platform/audit-logs
```

---

## 3. Complete 13-Role Navigation Matrix

| Role | Default Landing | Primary Visible Navigation Groups |
|---|---|---|
| `PLATFORM_OWNER` | `/app/dashboard` | Full `/app/*` + Full `/platform/*` |
| `PLATFORM_ADMIN` | `/platform/overview` | Full `/platform/*` + `/app/clients`, `/app/settings/*`, `/app/workforce/*`, `/app/automation/*` |
| `OPERATIONS_MANAGER` | `/app/dashboard` | Dashboard, Clients, Inbox, Operations (all), Workforce, Quality/SLA, Reports, Automation, Knowledge, Support |
| `TEAM_LEAD` | `/app/dashboard` | Dashboard, Inbox, Operations (Orders, COD, Courier, Returns, Catalog), Workforce (Teams, Shifts, Tasks), Quality, Knowledge |
| `OPERATIONS_EXECUTIVE` | `/app/inbox/assigned` | My Dashboard, Assigned Inbox, My Tasks, Assigned Orders/COD/Courier/Returns, Attendance, Knowledge, Notifications |
| `QA_REVIEWER` | `/app/quality/reviews` | QA Queue & Reviews, Quality Reports, Read-only Inbox/Orders (for sampling), Knowledge |
| `FINANCE_MANAGER` | `/app/finance/overview` | Finance (Overview, Invoices, Payments, Expenses, Payroll, Profitability), Subscriptions, Client Financial Reports |
| `SALES_AGENT` | `/app/crm/pipeline` | CRM (Leads, Pipeline, Proposals, Contracts), Marketing (Campaigns, Referrals), Client Onboarding (read) |
| `SUPPORT_AGENT` | `/app/support/tickets` | Support Tickets, Clients (read-only), Orders (read-only for troubleshooting), Knowledge |
| `CLIENT_OWNER` | `/portal/dashboard` | Full `/portal/*` (Dashboard, Approvals, Inbox, Orders, Customers, Products, Courier, Returns, Reports, Team, Subscription/Invoices, Tickets, Settings) |
| `CLIENT_MANAGER` | `/portal/dashboard` | Dashboard, Approvals (if permitted), Inbox, Orders, Customers, Products, Courier, Returns, Reports, Tickets, Business Settings |
| `CLIENT_STAFF` | `/portal/orders` | Strictly granted operational items (e.g., Orders, Products, Courier read, Tickets own) |
| `CLIENT_FINANCE_VIEWER` | `/portal/invoices` | Subscription, Invoices, Payments, Courier Settlements, Financial Reports (read-only) |
