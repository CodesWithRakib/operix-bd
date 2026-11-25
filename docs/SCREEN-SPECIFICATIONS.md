# Complete UI Screen Specifications (`UI-001` – `UI-086` + `WIDGET-001`)

**Frontend Standards:** [FRONTEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/FRONTEND-ARCHITECTURE.md)  
**Route Tree:** [07-UI-ROUTES-AND-SCREENS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/07-UI-ROUTES-AND-SCREENS.md)

Every screen implements all 5 standard UI states: **Loading** (skeleton), **Empty** (actionable illustration/CTA), **Error** (retry button + correlation `requestId`), **Permission Denied** (`403` inline banner or redirect), and **Success** (toast + live data refresh), plus full Bangla (`bn`) and English (`en`) localization and keyboard/screen-reader accessibility.

---

## 1. Public & Authentication Screens (`UI-001` – `UI-005`)

| ID | Route | Roles | Purpose & Components | API Deps & Forms | Responsive & States |
|---|---|---|---|---|---|
| `UI-001` | `/login` | Public | Email/password sign-in; redirects authenticated users to `/app/dashboard`, `/portal/dashboard`, or `/platform/overview` | `API-001` (`LoginSchema`), RHF+Zod, remembers `redirect` param cleanly | Centered card (`max-w-md`), rate-limit cooldown banner on `429` |
| `UI-002` | `/forgot-password` | Public | Request single-use reset link | `API-005`; always renders generic neutral confirmation to prevent enumeration | Responsive card, inline email validation |
| `UI-003` | `/reset-password` | Public | Set >= 12-char password with `token` query param | `API-006`; password strength indicator + confirmation match | Redirects to `/login` with success toast on completion |
| `UI-004` | `/mfa/verify` | Pre-auth MFA | Enter 6-digit TOTP or single-use backup code | `API-002`; auto-focus numeric input, toggle for backup code | Blocks surface access until verified |
| `UI-005` | `/invite/accept` | Public | Accept employee or client member invitation, set name + password | `API-007`; validates non-expired token on mount | Handles expired/used token with admin-contact guidance |

---

## 2. Staff Workspace Screens (`/app/*`, `UI-006` – `UI-059`)

### Overview & CRM (`UI-006` – `UI-015`)
| ID | Route | Roles & `PERM` | Components, Filters, Modals & API Dependencies |
|---|---|---|---|
| `UI-006` | `/app/dashboard` | All Operix Staff (`PERM-078` / role-scoped) | Role-adaptive KPI cards (MRR/Clients for Owner; SLA/Queue/Workload for Ops; Assigned Tasks/Inbox for Exec), alert rail (provider failures, overdue COD, SLA warnings), quick links to filtered lists. APIs: `API-122`, `API-133`. |
| `UI-007` | `/app/crm/leads` | Sales/Ops Mgr/Admin (`PERM-012`) | `DataTable` + View Switcher (Table / Kanban link), filters (`stage`, `source`, `assignedTo`, `search`), New Lead Drawer (`API-015` with live BD phone duplicate warning dialog). |
| `UI-008` | `/app/crm/leads/[id]` | Sales/Ops Mgr/Admin (`PERM-012`) | Lead header + stage stepper, Contact/Page details, Activity & Demo Timeline (`API-019`), Follow-up scheduler, Linked Proposals/Contracts, **"Convert to Client" Modal** (`API-020` enabled only on `WON` stage). |
| `UI-009` | `/app/crm/pipeline` | Sales/Ops Mgr/Admin (`PERM-012`) | Drag-and-drop / menu-accessible Kanban board across 8 stages (`NEW`..`LOST`), stage count & estimated volume totals, quick-loss reason modal (`API-017`). |
| `UI-010` | `/app/crm/proposals` | Sales/Admin (`PERM-012`/`018`) | Proposals table (`API-022`), status filter (`DRAFT`/`SENT`/`ACCEPTED`/`REJECTED`), Create Proposal Drawer with BDT monthly fee preview & plan selector. |
| `UI-011` | `/app/crm/contracts` | Sales/Admin (`PERM-012`/`018`) | Contracts registry (`API-023`), R2 PDF upload, signer metadata, status pills. |
| `UI-012` | `/app/clients` | Ops Mgr/Sales/Admin (`PERM-019`) | Active/onboarding/suspended client table (`API-026`), search by name/slug, plan & status filters, New Direct Client Modal (`API-027`). |
| `UI-013` | `/app/clients/[id]` | Assigned Staff / Ops Mgr (`PERM-019`) | Client overview tabs: Profile & Escalation contacts (`API-029`), Policies & Settings (`API-030`), Business Hours & BD Holidays (`API-031`), Assigned Staff list (`API-111`), Suspend Confirmation Dialog (`API-035` requires reason). |
| `UI-014` | `/app/clients/[id]/onboarding` | Onboarding/Ops Mgr (`PERM-023`) | Dynamic checklist progress bar (`API-032`), required vs optional badges, Service Agreement status (`API-034`), "Complete & Activate Service" button (`API-033`, disabled with tooltip if mandatory items open). |
| `UI-015` | `/app/clients/[id]/channels` | Admin/Ops Mgr (`PERM-028`/`029`) | Channel cards (Messenger, Instagram, WhatsApp, Web Chat) displaying `connection_status` badge, token expiry countdown, OAuth/Embedded Signup trigger (`API-042`), disconnect confirmation (`API-044`), actionable error guide. |

### Subscriptions & Unified Inbox (`UI-016` – `UI-023`)
| ID | Route | Roles & `PERM` | Components, Filters, Modals & API Dependencies |
|---|---|---|---|
| `UI-016` | `/app/subscriptions/plans` | Owner/Admin/Finance (`PERM-024`/`025`) | Configurable plans table & Plan Editor Modal (`API-036`) setting BDT minor price, order/convo/call quotas, feature toggles. |
| `UI-017` | `/app/subscriptions` | Finance/Ops Mgr/Admin (`PERM-025`) | Tenant subscriptions table (`DRAFT`..`SUSPENDED`), usage meters (`API-037`), Renew/Upgrade/Suspend drawers (`API-038`, `API-039`). |
| `UI-018` | `/app/subscriptions/invoices` | Finance/Admin (`PERM-081`) | Cross-tenant invoices list (`API-125`), status tabs, Issue Invoice confirmation (`API-126`), Credit/Debit Adjustment modal (`API-127`). |
| `UI-019` | `/app/subscriptions/payments` | Finance/Admin (`PERM-084`) | Payment ledger (`API-130`), SSLCommerz/bKash/Nagad gateway status + Manual Bank/MFS Proof Reconciliation Drawer (`API-130`). |
| `UI-020` | `/app/inbox/all` | Ops Staff (`PERM-035`) | Three-panel Inbox shell (`ConversationList` \| `ActiveThread` \| `ContextSidebar`), filters (`channel`, `status`, `priority`, `unread`, `search`), realtime Socket.IO updates. (`UI-021` `/app/inbox/assigned`, `UI-022` `/app/inbox/unassigned` preset filters). |
| `UI-023` | `/app/inbox/[conversationId]` | Ops Staff (`PERM-035`–`041`) | **Center:** Cursor-paginated message timeline (`API-062`), distinct `QUEUED`/`SENT`/`DELIVERED`/`READ`/`FAILED`/`UNKNOWN` status ticks + retry action, 24h Meta window countdown banner, toggleable Composer (`Reply` vs yellow-tinted `Internal Note` `API-066`), Saved Replies picker (`/shortcut`, `API-067`), Attachment presigned uploader (`API-064`), **"Suggest AI Reply" button** (`API-068` inserts editable draft tagged AI-generated; never auto-sends). **Right:** Customer profile (`API-053`), linked orders (`API-078`), **"Create Order" SlideOverDrawer** (`API-079` pre-linked to `sourceConversationId`), Knowledge Search drawer (`API-137`). |

### Operations: Customers, Orders, COD, Courier, Returns, Catalog (`UI-024` – `UI-034`)
| ID | Route | Roles & `PERM` | Components, Filters, Modals & API Dependencies |
|---|---|---|---|
| `UI-024` | `/app/operations/customers` | Ops Staff (`PERM-030`) | Tenant-scoped customer directory (`API-051`), exact phone search (`phone_search_hash`), masked PII unless `PERM-031`, Create Customer Drawer (`API-052`). |
| `UI-025` | `/app/operations/customers/[id]` | Ops Staff (`PERM-030`) | Customer 360: unmasked PII button (logged), channel identities (`PSID`/`IGSID`/`WA`), order history, RTO counter, **"Merge Duplicate Customer"** modal (`API-055`). |
| `UI-026` | `/app/operations/orders` | Ops Staff (`PERM-042`) | Server-paginated Orders table (`API-078`), status tabs, CSV Import modal (`API-080`), bulk status/courier selection bar with preflight confirm, Create Order Drawer (`API-079`). |
| `UI-027` | `/app/operations/orders/[id]` | Ops Staff (`PERM-042`–`046`) | Order header & status badge, line-item & shipping address snapshots, BDT poysha breakdown, COD verification attempts timeline, shipments & tracking, returns, action menu filtered strictly by valid state transitions (`API-083`, `API-084`), client/internal order notes (`API-086`), audit log tab. |
| `UI-028` | `/app/operations/verification` | Ops Staff / Lead (`PERM-048`–`050`) | COD Verification Queue (`API-087`): callback-due priority highlight, click-to-open Call Workspace showing client script, advisory risk flags with plain-language reasons (no "fraud" badge), one-click outcome buttons (`CONFIRMED`, `NO_ANSWER`, `BUSY`, `WRONG_NUMBER`, `CANCEL_REQUESTED`, `CALLBACK_REQUESTED` with datetime picker `API-089`). |
| `UI-029` | `/app/operations/courier` | Ops Staff / Lead (`PERM-052`–`055`) | Courier Board (`API-094`) with tabs: `Ready to Ship`, `Booked/In Transit`, `Failed/RTO`, `Unknown / Needs Reconciliation` (purple banner + one-click Reconcile `API-098`), Bulk Booking Preflight Modal (`API-096`), Settlements Reconciliation tab (`API-100`). |
| `UI-030` | `/app/operations/shipments/[id]` | Ops Staff (`PERM-052`) | Consignment/tracking ID, live Sync Tracking button (`API-097`), normalized event timeline, Cancel modal (`API-099`). |
| `UI-031` | `/app/operations/returns` | Ops Staff / Lead (`PERM-056`–`060`) | Returns & Refunds queue (`API-101`), filters (`status`, `requestType`), New Return Drawer (`API-102`). |
| `UI-032` | `/app/operations/returns/[id]` | Ops Staff / Finance (`PERM-056`–`060`) | Item quantities, evidence photo gallery (signed R2 URLs), Approve/Reject (`API-104`), Receive & Restock form (`API-105`), Refund calculation & maker-checker Approval/Execute buttons (`API-106`, `API-107`), Create Exchange Order link (`API-108`). |
| `UI-033` | `/app/operations/products` | Ops Staff / Lead (`PERM-061`–`063`) | Products & Variants table (`API-070`, hides `costPriceMinor` without `PERM-062`), Create/Edit Product Drawer (`API-071`, `API-073`), CSV Bulk Import Modal (`API-076` displaying downloadable CSV error file), Export CSV (`API-077`). |
| `UI-034` | `/app/operations/inventory` | Ops Staff / Lead (`PERM-061`, `064`) | Low-stock alert table + `inventory_movements` ledger (`API-075`), Reasoned Stock Adjustment Modal (`API-074`). |

### Workforce, Quality, Reports, Finance, Marketing, Automation, Knowledge, Support, Settings (`UI-035` – `UI-059`)
| ID | Route | Roles & `PERM` | Key Components & API Dependencies |
|---|---|---|---|
| `UI-035` | `/app/workforce/employees` | Ops Mgr / Admin (`PERM-065`–`066`) | Employee directory (`API-109`), Invite Employee Modal, Staff-to-Client Assignment Drawer (`API-111`), Offboard/Terminate Modal (`API-110` displaying open tasks requiring reassignment). |
| `UI-036` | `/app/workforce/teams` | Ops Mgr / Lead (`PERM-065`–`066`) | Teams CRUD, Team Members & Team-Client Assignments (`API-112`). |
| `UI-037` | `/app/workforce/shifts` | Ops Mgr / Lead (`PERM-067`) | Weekly shift calendar, Shift Creation, End-of-Shift Handover Modal (`API-113`). |
| `UI-038` | `/app/workforce/attendance` | All Staff / Mgr (`PERM-067`) | Clock-in/Clock-out widget + attendance log + Audited Correction Modal (`API-114`) + Leave Requests tab (`API-115`). |
| `UI-039` | `/app/workforce/tasks` | All Staff (`PERM-068`–`071`) | Kanban/Table operational task board (`API-116`, `API-117`), priority/due-date filters, reassignment & comments. |
| `UI-040` | `/app/quality/reviews` | QA Reviewer / Lead / Ops (`PERM-073`–`074`) | QA Sampling & Review Queue (`API-119`), filters by agent/tenant/pass-fail. |
| `UI-041` | `/app/quality/reviews/[id]` | QA Reviewer / Reviewed Staff (`PERM-073`–`074`) | Split screen: Left read-only immutable snapshot of conversation/order/call; Right versioned checklist scorer with evidence notes, Rework Task creator (`API-119`), Employee Acknowledge button (`API-120`). |
| `UI-042` | `/app/quality/sla` | Ops Mgr / Lead (`PERM-075`) | SLA Policies editor (`API-121`), BD Holiday/Business Hours integration preview, SLA Breach & Override log (`API-154`). |
| `UI-043` | `/app/quality/reports` | QA / Ops Mgr (`PERM-073`, `078`) | QA score distribution, top deduction categories, agent coaching trends (`API-122`). |
| `UI-044` | `/app/reports/operations` | Ops Mgr / Lead (`PERM-078`, `080`) | Standardized operations KPI cards, `Asia/Dhaka` timezone badge, inbox/SLA/COD summary charts, Async Export trigger (`API-122`–`API-124`). |
| `UI-045` | `/app/reports/orders` | Ops Mgr / Lead / Finance (`PERM-078`, `080`) | Orders by status, channel, repeat-customer rate, and async CSV/XLSX/PDF export (`API-122`–`API-124`). |
| `UI-046` | `/app/reports/courier` | Ops Mgr / Lead (`PERM-078`, `080`) | Delivery success, RTO rates, and amber `dataCompleteness` warning banner flagging `UNKNOWN` / unsynced shipments (`API-122`–`API-124`). |
| `UI-047` | `/app/reports/staff` | Ops Mgr / Lead (`PERM-078`, `080`) | Staff workload, shift productivity paired with QA score context (never visible to client roles, `API-122`). |
| `UI-048` | `/app/reports/clients` | Ops Mgr / Owner / Finance (`PERM-078`–`080`) | Cross-client usage vs quotas, SLA adherence, and export downloads drawer (`API-122`–`API-124`). |
| `UI-049` | `/app/finance/overview` | Finance Mgr / Owner (`PERM-079`, `081`, `084`) | MRR, net collection rate, receivables aging (`0-15d`/`16-30d`/`30+d`), cash flow strictly separate from seller COD (`API-122`). |
| `UI-050` | `/app/finance/expenses` | Finance Mgr / Owner (`PERM-086`–`088`) | Operix operating expenses by category/vendor + Maker-Checker Approval modal (`created_by <> approved_by`, `API-131`). |
| `UI-051` | `/app/finance/payroll` | Finance Mgr / Owner (`PERM-089`) | Employee monthly salary records (`base`, `bonus`, `deduction`, computed `netPayMinor`) & approval (`API-132`). |
| `UI-052` | `/app/finance/profitability` | Finance Mgr / Owner (`PERM-079`) | Client-level service contribution P&L (`SaaS Revenue - Allocated Staff Cost - Direct Expenses`), strictly excluding seller COD (`API-122`). |
| `UI-053` | `/app/marketing/campaigns` | Sales / Marketing / Owner (`PERM-090`) | Acquisition campaigns table, budget/spend, honest conversion & CAC (`null` when 0 conversions, unattributed leads labeled, `API-024`, `API-122`). |
| `UI-054` | `/app/marketing/referrals` | Sales / Marketing / Owner (`PERM-090`) | Referral partner attribution, payout eligibility status, and Client Testimonial Consent ledger (`API-025`, `API-152`). |
| `UI-055` | `/app/automation/workflows` | Ops Mgr / Admin (`PERM-093`–`094`) | Automation workflows list, active version badge, enable/disable toggle (`API-135`). |
| `UI-056` | `/app/automation/workflows/[id]` & `/app/automation/runs` | Ops Mgr / Admin (`PERM-093`–`095`) | Immutable Trigger->Condition->Action versioned builder (edit clones draft), AI opt-in inspector, Runs & DLQ step retry (`API-135`–`136`). |
| `UI-057` | `/app/knowledge/{articles,articles/[id],categories}` | Staff (`PERM-096`–`097`) | Searchable SOP/KB (`API-137`), visibility tag (`INTERNAL_ONLY` vs `TENANT_SHARED`), version history, Mandatory Acknowledgment button (`API-138`), Expiry review badge. |
| `UI-058` | `/app/support/tickets` & `[id]` | Support / Staff (`PERM-103`–`105`) | Ticket queue (`API-140`), Thread view separating Public Client Replies from Internal Staff Notes (`API-141`), Escalation & SLA timer. |
| `UI-059` | `/app/notifications` & `/app/settings/{profile,security,roles,permissions,integrations,templates,audit-logs}` | Auth User / Admin (`PERM-091`–`102`) | Notification Centre + Quiet Hours (`API-133`–`134`), TOTP MFA Setup & Session Revocation (`API-009`–`012`), RBAC Role Matrix Editor, Notification Templates (`bn`/`en`), Audit Log Explorer (`API-142`), Data Export/Deletion Requests (`API-143`). |

---

## 3. Client Portal Screens (`/portal/*`, `UI-060` – `UI-076`)

Strictly scoped to the authenticated client member's single `tenant_id`. Internal staff notes (`internal_notes`, `order_notes` where `isClientVisible=false`, `support_messages` where `isInternalNote=true`), Operix internal finance, and other tenants are **never rendered or returned by API**.

| ID | Route | Client Roles | Key Capabilities & API Dependencies |
|---|---|---|---|
| `UI-060` | `/portal/dashboard` | All Client Roles | Seller KPIs (Orders, COD Confirmed, In Transit, Delivered, Return Rate), Subscription Quota Usage bar, Pending Client Approvals banner (`API-122`, `API-037`, `API-139`). |
| `UI-061` | `/portal/approvals` | Client Owner / Manager (`PERM-077`) | Dedicated Client Approvals queue (`client_approvals`: Refunds, High-Value Cancellations, AI Opt-in) with Approve/Reject decision + mandatory reason (`API-139`). |
| `UI-062` | `/portal/inbox` & `[conversationId]` | Client Owner / Manager (`PERM-035`, toggleable `DEC-B04`) | Read-only (or permitted) tenant customer threads (`API-056`, `API-062`); internal staff notes excluded by backend (`403`). |
| `UI-063` | `/portal/orders`, `/portal/orders/new`, `/portal/orders/[id]` | Client Owner / Mgr / Staff / Fin (`PERM-042`–`045`) | View tenant orders, create self-service order (`API-079`), request cancellation, inspect shipment tracking & snapshots. |
| `UI-064` | `/portal/customers` | Client Owner / Mgr / Staff (`PERM-030`) | Tenant customers (PII masked unless `PERM-031` granted). |
| `UI-065` | `/portal/products` | Client Owner / Mgr / Staff (`PERM-061`–`064`) | Manage seller catalog, variants, prices, stock adjustments, CSV import (`API-070`–`077`). |
| `UI-066` | `/portal/courier` | Client Owner / Mgr / Staff / Fin (`PERM-052`) | Shipment tracking board & COD courier settlement summary (`API-094`, `API-100`). |
| `UI-067` | `/portal/returns` & `/portal/returns/[id]` | Client Owner / Mgr (`PERM-056`–`058`) | Inspect returns, customer photo evidence, approve/reject return/refund (`API-101`–`107`). |
| `UI-068` | `/portal/reports` | Client Owner / Mgr / Fin (`PERM-078`, `080`) | Seller operational, delivery, product, and COD reports + async export downloads (`API-122`–`124`). |
| `UI-069` | `/portal/team` | Client Owner (`PERM-076`) | Invite `CLIENT_MANAGER` / `CLIENT_STAFF` / `CLIENT_FINANCE_VIEWER`, suspend/remove members (`API-040`). |
| `UI-070` | `/portal/subscription` & `/portal/invoices` | Client Owner / Fin Viewer (`PERM-025`, `081`) | Plan quotas, usage breakdown (`API-037`), Invoice PDF download (`API-125`), **"Pay Invoice Now"** via SSLCommerz/bKash/Nagad (`API-128`). |
| `UI-071` | `/portal/tickets` & `/portal/tickets/[id]` | Client Roles (`PERM-103`–`104`) | Raise support tickets, reply to Operix support, submit 1–5 CSAT rating (`API-140`, `API-141`). |
| `UI-072` | `/portal/notifications` | All Client Roles (`PERM-091`) | Notification inbox & quiet hours preferences (`API-133`, `API-134`). |
| `UI-073` | `/portal/settings/business` | Client Owner / Mgr (`PERM-021`) | Brand profile, escalation contacts, return/refund/delivery policies, and Service Agreement status (`API-029`, `API-034`). |
| `UI-074` | `/portal/settings/channels` | Client Owner / Mgr (`PERM-028`–`029`) | Official Meta OAuth / WhatsApp Embedded Signup Channel Connector + Website Live Chat Widget Customizer (`API-041`–`044`, `API-050`). |
| `UI-075` | `/portal/settings/business-hours` | Client Owner / Mgr (`PERM-021`) | 7-day operating hours editor & Bangladesh public holiday calendar (`API-031`). |
| `UI-076` | `/portal/settings/notifications` | Client Owner / Mgr (`PERM-091`) | Portal notification channel preferences & quiet hours configurator (`API-134`). |

---

## 4. Platform Admin Screens (`/platform/*`, `UI-077` – `UI-086`) & Website Widget (`WIDGET-001`)

| ID | Route | Roles & `PERM` | Key Capabilities & API Dependencies |
|---|---|---|---|
| `UI-077` | `/platform/overview` | Owner / Plat. Admin (`PERM-001`) | App vs External Provider health matrix, active tenants, queue backlog depth, webhook failure rate, maintenance banner toggle (`API-144`, `API-150`). |
| `UI-078` | `/platform/users` | Owner / Plat. Admin (`PERM-003`–`004`) | Global user directory, suspend/revoke sessions, MFA reset, role bindings (`API-149`). |
| `UI-079` | `/platform/tenants` | Owner / Plat. Admin (`PERM-005`–`006`) | All tenants status control, suspension/offboarding, entitlement overrides (`API-026`, `API-035`). |
| `UI-080` | `/platform/plans` | Owner / Plat. Admin (`PERM-024`) | Global subscription plan & feature catalog (`API-036`). |
| `UI-081` | `/platform/integrations` | Owner / Plat. Admin (`PERM-007`) | Global Meta/WhatsApp/Courier/SSLCommerz/AI app health, rate-limit metrics, circuit-breaker status (`API-144`). |
| `UI-082` | `/platform/webhooks` | Owner / Plat. Admin (`PERM-007`, `009`) | Searchable `webhook_events` inspector (sanitized JSON viewer) + idempotent Replay button (`API-145`). |
| `UI-083` | `/platform/jobs` | Owner / Plat. Admin (`PERM-008`–`009`) | BullMQ queue monitor & `job_failures` DLQ console with reason-audited Retry (`API-146`). |
| `UI-084` | `/platform/feature-flags` | Owner / Plat. Admin (`PERM-010`) | Global & per-tenant feature flags (`sms_enabled`, `ai_enabled`, etc.) (`API-147`). |
| `UI-085` | `/platform/backups` & `/platform/security-events` | Owner / Plat. Admin (`PERM-011`, `098`) | Automated PG backup logs, record Restore Drill verification (`API-148`), security alerts (`REFRESH_TOKEN_REUSE`, invalid webhook spikes). |
| `UI-086` | `/platform/audit-logs` | Owner / Plat. Admin (`PERM-098`) | Platform-wide immutable audit explorer (`API-142`). |
| `WIDGET-001` | Embedded JS (`widget.js`) | Public Website Visitor | Lightweight shadow-DOM chat launcher + consent banner + realtime thread (`API-047`–`049`), responsive mobile fullscreen drawer, Bangla/English toggle. |
