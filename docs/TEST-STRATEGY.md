# Master Testing Strategy & Test Case Catalogue (`TEST-001` – `TEST-140`)

**Toolchain (`ADR-018`):** Vitest (Unit, Integration, Contract, Frontend Components), Playwright + `@axe-core/playwright` (E2E & WCAG 2.1 AA Accessibility), k6 (Load & Performance)  
**Baseline Release Gates:** [12-TESTING-AND-ACCEPTANCE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/12-TESTING-AND-ACCEPTANCE.md)

---

## 1. Testing Pyramid & Environments

| Layer | Runner & Environment | Isolation & Data Policy | CI Requirement |
|---|---|---|---|
| **Unit** | Vitest (Node / jsdom) | Pure functions, state machines, Zod contracts, calculators, redactors — no DB/network | Every PR (`< 30s`) |
| **Integration** | Vitest + real Docker PostgreSQL 18 (with RLS + `operix_app` role) + Redis + MinIO | Fresh schema migrations + synthetic test fixtures per suite; external HTTP mocked via Nock/MSW | Every PR |
| **Contract** | Vitest + OpenAPI JSON schema validator | Verifies `@operix/contracts` Zod schemas match Swagger output and provider webhook/adapter fixtures | Every PR |
| **Frontend Component** | Vitest + React Testing Library | Forms, RBAC `<PermissionGate>`, 5 UI states (`loading`, `empty`, `error`, `forbidden`, `success`) | Every PR |
| **E2E & Accessibility** | Playwright + `axe-core` against running Next.js + NestJS + Worker + MinIO + Mailpit | Complete browser flows across `/app`, `/portal`, `/platform`, and `widget.js` at desktop & `375px` mobile | Main branch / Phase sign-off |
| **Non-Functional / Chaos** | k6 + fault-injection harness | `200` concurrent users (`p95 < 500 ms`), Redis drop recovery, worker `SIGTERM` drain | `PHASE-20` & `PHASE-21` |

---

## 2. Module Test Case Catalogue (`TEST-001` – `TEST-120`)

Every module has 6 structured test cases (`P0` = Release Blocker, `P1` = High, `P2` = Standard). All test cases target automated CI execution (`AUTO_CI`).

| ID | Mod | Type | Scenario | Preconditions | Test Steps | Expected Result | Priority |
|---|---|---|---|---|---|---|---|
| `TEST-001` | `MOD-001` | Unit | BD phone normalization & handle matching | None | Pass `01712345678`, `8801712345678`, `+8801712345678` and invalid `01112345678` | First 3 normalize to `+8801712345678`; `011...` rejected | `P0` |
| `TEST-002` | `MOD-001` | Unit | Lead stage state transitions | Lead in `NEW` | Attempt `NEW->WON` and `NEW->LOST` without `lostReason` | Both rejected with validation/transition errors | `P1` |
| `TEST-003` | `MOD-001` | Integration | Sales Agent lead scope isolation | Lead A owned by Agent 1; Lead B by Agent 2 | Agent 1 calls `GET/PATCH /crm/leads/{leadB}` | Returns `403 PERMISSION_DENIED` | `P0` |
| `TEST-004` | `MOD-001` | Integration | Atomic idempotent `WON` conversion | Lead in `WON` | Trigger `POST /crm/leads/:id/convert` twice with same `Idempotency-Key`; simulate error mid-tx | First returns created tenant+sub; duplicate key returns same IDs; failed tx rolls back `tenants` | `P0` |
| `TEST-005` | `MOD-001` | Frontend | Duplicate lead warning modal | Existing lead with phone `01712345678` | Submit Create Lead drawer with matching phone | Warning alert displays existing lead; allows explicit confirm | `P1` |
| `TEST-006` | `MOD-001` | E2E | Lead-to-Active-Client journey | Sales & Admin accounts seeded | Create lead -> log demo -> proposal -> WON -> convert -> owner accepts invite | Client Owner logs into `/portal` with linked lead history | `P0` |
| `TEST-007` | `MOD-002` | Unit | Onboarding completion gate | Checklist has 1 incomplete `is_required=true` item | Call `canCompleteOnboarding(checklist)` | Returns false with missing `item_key` list | `P0` |
| `TEST-008` | `MOD-002` | Unit | Subscription quota threshold calculator | Starter plan (`150` orders) | Compute usage at `120` and `150` orders | Emits `80%` warning at `120`, `100%` limit at `150` | `P1` |
| `TEST-009` | `MOD-002` | Integration | Append-only idempotent usage metering | Active tenant subscription | Call `recordUsage` twice with identical `source_entity_id` | Only 1 `usage_records` row inserted | `P0` |
| `TEST-010` | `MOD-002` | Integration | Entitlement guard blocks `SUSPENDED` tenant | Tenant subscription in `SUSPENDED` | Call `POST /orders` & `POST /conversations/:id/messages` | Both rejected `403 SUBSCRIPTION_LIMIT_EXCEEDED` | `P0` |
| `TEST-011` | `MOD-002` | Frontend | Business hours & agreement UI | Logged in Client Owner | Configure Sat–Thu hours & accept agreement in `/portal` | Validation blocks `closeTime <= openTime`; agreement saved | `P1` |
| `TEST-012` | `MOD-002` | E2E | Onboarding checklist -> activate -> suspend/restore | Converted tenant `PENDING_SETUP` | Complete items -> activate -> exceed grace -> pay -> active | Status transitions accurately end-to-end | `P0` |
| `TEST-013` | `MOD-003` | Unit | Meta 24h window & `HUMAN_AGENT` policy | Thread `last_customer_message_at = -26h` | Attempt free-form send, automated `HUMAN_AGENT`, manual `HUMAN_AGENT`, WA template | Free-form & automated `HUMAN_AGENT` rejected; manual human tag (<7d) & WA template pass | `P0` |
| `TEST-014` | `MOD-003` | Unit | Raw-body `X-Hub-Signature-256` & normalizers | Meta webhook fixtures | Verify exact buffer signature vs 1-byte tampered JSON | Exact buffer passes; tampered fails timing-safe check | `P0` |
| `TEST-015` | `MOD-003` | Integration | Webhook deduplication & tenant resolution | Active FB connection for Tenant A | POST identical signed Meta webhook 3x | 1 `webhook_events` row, 1 `messages` row in Tenant A | `P0` |
| `TEST-016` | `MOD-003` | Integration | Internal notes & cross-tenant socket isolation | Client user in Tenant A; Staff in Tenant A | Client calls `GET /conversations/:id/notes`; Client A tries joining `tenant:{B}:inbox` | Notes API returns `403`; Socket room join denied | `P0` |
| `TEST-017` | `MOD-003` | Frontend | Reply vs Internal Note composer & delivery ticks | Conversation open in Inbox | Toggle Internal Note, submit Reply | Yellow banner shown on note; message displays `QUEUED -> SENT` | `P0` |
| `TEST-018` | `MOD-003` | E2E | Website widget <-> Staff Inbox live chat | Tenant A widget enabled (`allowed_origins` matched) | Visitor opens widget, accepts consent, sends Bangla msg; Agent replies | Message arrives `< 3s` both directions | `P0` |
| `TEST-019` | `MOD-004` | Unit | Server-side BDT poysha order pricing | Variant price `120000` (BDT 1200) | Submit qty 2, discount `10000`, delivery `7000`, tampered client price `100` | Server calculates `totalMinor = 237000`, ignores `100` | `P0` |
| `TEST-020` | `MOD-004` | Unit | Order finite-state machine | Order in `DELIVERED` | Attempt `DELIVERED -> DRAFT` or `DELIVERED -> CANCELLED` | Rejected `422 INVALID_STATE_TRANSITION` | `P0` |
| `TEST-021` | `MOD-004` | Integration | Idempotent create & concurrent stock lock | Variant `stock_quantity = 1` | Fire 2 parallel `POST /orders` without same key; fire 2 with same key | Parallel without same key: 1 succeeds, 1 fails `INSUFFICIENT_STOCK`; same key returns 1 order | `P0` |
| `TEST-022` | `MOD-004` | Integration | Historical price snapshot immutability | Order placed at `100000` | Update catalog variant price to `150000`, fetch order | Order item snapshot remains `100000` | `P0` |
| `TEST-023` | `MOD-004` | Frontend | Inbox quick-order drawer | Open Inbox conversation | Select product/qty, enter BD address, submit | Displays server BDT total & links order badge in thread | `P1` |
| `TEST-024` | `MOD-004` | E2E | Conversation -> Order -> Cancel Approval -> Stock Release | High-value threshold BDT 5,000 | Create order BDT 6,000 -> confirm -> request cancel -> client approves | Order `CANCELLED`; variant stock restored in ledger | `P0` |
| `TEST-025` | `MOD-005` | Unit | Advisory risk advisor neutrality | Customer with `rto_count = 2` | Run `RiskAdvisorService.evaluate()` | Emits `PRIOR_RTO_HISTORY` reason without "fraud" wording | `P1` |
| `TEST-026` | `MOD-005` | Unit | Max attempts escalation threshold | `cod_max_attempts = 3`, count = 2 | Log 3rd `NO_ANSWER` attempt | Task transitions to `ESCALATED` | `P0` |
| `TEST-027` | `MOD-005` | Integration | `CONFIRMED` updates order & cancels callbacks | Pending verification task + callback | `POST /verification-tasks/:id/attempts` (`CONFIRMED`) | Task `CONFIRMED`, order `READY_TO_SHIP`, callbacks `CANCELLED` | `P0` |
| `TEST-028` | `MOD-005` | Integration | Callback scheduling delayed BullMQ job | Pending verification task | Submit `CALLBACK_REQUESTED` with past timestamp, then future +2h | Past fails `422`; future inserts `callback_schedules` & BullMQ job | `P1` |
| `TEST-029` | `MOD-005` | Frontend | COD Queue callback sorting & script display | 2 tasks (1 overdue callback, 1 new) | Load `/app/operations/verification` | Overdue callback pinned top; client script rendered | `P1` |
| `TEST-030` | `MOD-005` | E2E | COD order -> Callback -> Confirmed -> Ready to ship | COD order created | Log `CALLBACK_REQUESTED`, then `CONFIRMED` | Order moves from COD Queue to Courier Ready-to-Ship | `P0` |
| `TEST-031` | `MOD-006` | Unit | Courier status normalizers | Steadfast/Pathao/RedX sample webhooks | Parse `partial_delivered`, `Delivery_Failed`, `ready-for-delivery` | Mapped accurately to canonical `shipment_status` | `P0` |
| `TEST-032` | `MOD-006` | Unit | `UNKNOWN` reconciliation logic | Shipment `UNKNOWN`; mock returns existing CID | Run `ReconciliationService.reconcile()` | Transitions `UNKNOWN -> BOOKED` without creating 2nd parcel | `P0` |
| `TEST-033` | `MOD-006` | Integration | Distributed lock prevents double shipment | Order `READY_TO_SHIP` | Send 2 concurrent `POST /shipments` for same `orderId` | Only 1 shipment created; 2nd returns conflict/existing | `P0` |
| `TEST-034` | `MOD-006` | Integration | Timeout sets `UNKNOWN` & never fakes success | Mock Steadfast API times out | Call `POST /shipments` | Shipment persisted `UNKNOWN` (`reconciliation_required=true`) | `P0` |
| `TEST-035` | `MOD-006` | Frontend | Bulk preflight & `UNKNOWN` tab | 2 orders (1 missing phone) | Trigger Bulk Book modal | Preflight rejects bad order, books valid, shows `UNKNOWN` tab clearly | `P1` |
| `TEST-036` | `MOD-006` | E2E | Ready-to-Ship -> Book -> Delivered -> COD Settlement | Mock courier webhook active | Book shipment -> deliver webhook -> record settlement | Order `DELIVERED`, settlement `netPayoutMinor` reconciled | `P0` |
| `TEST-037` | `MOD-007` | Unit | Eligible refund calculation | Paid order vs unpaid RTO order | Calculate eligible refund on 1 of 2 items vs unpaid RTO | Returns exact item price for paid; `0` for unpaid RTO | `P0` |
| `TEST-038` | `MOD-007` | Unit | Return item quantity cap | Ordered qty 2, previously returned 1 | Request return of qty 2 | Rejected `422` (`<= 1` allowed) | `P0` |
| `TEST-039` | `MOD-007` | Integration | Refund maker-checker enforcement | Refund requested by User A | User A attempts `POST /refunds/:id/approve`; User B approves | User A rejected `403`; User B succeeds | `P0` |
| `TEST-040` | `MOD-007` | Integration | Restock on return receipt | Variant stock = 5 | `POST /returns/:id/receive` with qty 2, `restockApproved=true` | Stock becomes 7 + `RETURN_RESTOCK` movement logged | `P0` |
| `TEST-041` | `MOD-007` | Frontend | Return photo evidence & client approval | Return with R2 photo | Client Owner opens `/portal/returns/[id]` & clicks Approve | Signed image loads; approval recorded with actor/time | `P1` |
| `TEST-042` | `MOD-007` | E2E | Delivered -> Return -> Client Approve -> Restock -> Refund | Delivered order | Full lifecycle through refund execution | Status `REFUNDED`, stock restored, audit complete | `P0` |
| `TEST-043` | `MOD-008` | Unit | Decimal string BDT->poysha CSV converter | `"149.99"`, `"1250"`, `"-5"` | Parse CSV currency strings | Returns `14999`, `125000`, rejects `"-5"` | `P0` |
| `TEST-044` | `MOD-008` | Unit | CSV row validator error isolation | 5-row CSV with 1 duplicate SKU | Run `CatalogImportService.validate()` | Rejects commit & emits exact error CSV row details | `P1` |
| `TEST-045` | `MOD-008` | Integration | Tenant-scoped SKU uniqueness | Tenant A & Tenant B | Both create SKU `"KURTI-01"`; Tenant A tries second `"KURTI-01"` | Cross-tenant succeeds; same-tenant duplicate fails `409` | `P0` |
| `TEST-046` | `MOD-008` | Integration | Cost price permission masking | Product with `costPriceMinor = 50000` | `OPERATIONS_EXECUTIVE` vs `CLIENT_OWNER` calls `GET /products` | Executive response omits `costPriceMinor`; Owner includes it | `P0` |
| `TEST-047` | `MOD-008` | Frontend | CSV import error download & low-stock UI | Variant below threshold | Upload invalid CSV; view inventory page | Error CSV downloadable; Low Stock badge shown | `P1` |
| `TEST-048` | `MOD-008` | E2E | Product -> Order reserve -> Adjust -> Cancel release | New product stock 10 | Order 2 -> manual -1 -> cancel order | Ledger shows `10 -> 8 -> 7 -> 9` accurately | `P0` |
| `TEST-049` | `MOD-009` | Unit | Leave dates & attendance reason validation | Employee record | Submit `endDate < startDate`; correct attendance with empty reason | Both rejected `422` | `P1` |
| `TEST-050` | `MOD-009` | Unit | Effective-dated `staff_client_assignments` | Assignment expired yesterday | Evaluate `isStaffAssigned(user, tenant)` | Returns `false` | `P0` |
| `TEST-051` | `MOD-009` | Integration | Termination instant session revocation | Logged-in staff with valid JWT + open task | Admin sets status `TERMINATED`; staff calls `GET /orders` | Immediately `401 SESSION_EXPIRED`; response lists open tasks | `P0` |
| `TEST-052` | `MOD-009` | Integration | Staff-to-client assignment boundary | Staff assigned to Tenant A only | Staff passes `X-Tenant-Id: TenantB` | Rejected `403 TENANT_SCOPE_VIOLATION` | `P0` |
| `TEST-053` | `MOD-009` | Frontend | Shift handover reassignment modal | Active shift with 2 open tasks | Complete handover wizard selecting Lead | Tasks reassigned & shift marked `COMPLETED` | `P1` |
| `TEST-054` | `MOD-009` | E2E | Employee invite -> assign -> work -> offboard | Admin & new staff email | Accept invite -> handle task -> terminate | Terminated employee blocked immediately | `P0` |
| `TEST-055` | `MOD-010` | Unit | Business-hours + BD holiday SLA math | Hours Sat–Thu 10:00–22:00 BST; Fri off | Ticket open Thu 21:45 BST, resolved Sun 10:15 BST | Calculates exact `30` business minutes | `P0` |
| `TEST-056` | `MOD-010` | Unit | QA checklist total & self-review guard | Checklist criteria summing to `90` | Publish checklist; Agent tries reviewing own thread | Checklist rejected (`!= 100`); self-review rejected (`403`) | `P0` |
| `TEST-057` | `MOD-010` | Integration | `QA_REVIEWER` read-only source isolation | QA Reviewer account | QA Reviewer calls `PATCH /orders/:id` & `POST /conversations/:id/messages` | Both return `403 PERMISSION_DENIED` | `P0` |
| `TEST-058` | `MOD-010` | Integration | Low QA score auto-creates rework task | Checklist pass threshold 80 | Submit review scoring `65` | Inserts `tasks` coaching item atomically | `P1` |
| `TEST-059` | `MOD-010` | Frontend | Split-screen read-only QA scorer | Sampled conversation | Load `/app/quality/reviews/[id]` | Source transcript read-only; scores bound to checklist version | `P1` |
| `TEST-060` | `MOD-010` | E2E | SLA 80% warning -> resolve -> QA fail -> acknowledge | SLA policy 60m | Trigger SLA warning -> resolve -> QA fails -> agent acknowledges | Audit & rework trail verified end-to-end | `P0` |
| `TEST-061` | `MOD-011` | Unit | Portal invite role restriction & last owner guard | 1 primary `CLIENT_OWNER` | Invite `PLATFORM_ADMIN`; attempt removing sole owner | Both rejected (`422` / `403`) | `P0` |
| `TEST-062` | `MOD-011` | Unit | Client response note stripping | Conversation with public msgs & `internal_notes` | Serialize for `CLIENT_OWNER` | Zero `internal_notes` present in serialized JSON | `P0` |
| `TEST-063` | `MOD-011` | Integration | Cross-tenant & cross-surface Portal block | `CLIENT_OWNER` of Tenant A | Request Tenant B `/orders`, `/tickets`, `/crm/leads`, `/admin/health` | All return `403` / `404` | `P0` |
| `TEST-064` | `MOD-011` | Integration | Single-use `client_approvals` decision | Pending approval | Decide `APPROVED` twice | 1st succeeds & updates target; 2nd returns `409` | `P0` |
| `TEST-065` | `MOD-011` | Frontend | Mobile portal (`375px`) & restricted nav | `CLIENT_FINANCE_VIEWER` at 375x812 | Render `/portal/invoices` | Responsive without overflow; Orders/Team nav hidden | `P1` |
| `TEST-066` | `MOD-011` | E2E | Portal KPI -> Approve Return -> Download Invoice | Active Tenant A client | Execute portal owner workflow | All approvals audited and reflected in Staff UI | `P0` |
| `TEST-067` | `MOD-012` | Unit | Dhaka midnight TZ boundary grouping | Orders at `17:55 UTC` & `18:05 UTC` | Aggregate daily orders in `Asia/Dhaka` | Assigned to day N (`23:55 BST`) and day N+1 (`00:05 BST`) | `P0` |
| `TEST-068` | `MOD-012` | Unit | Delivery success & incomplete data flags | 8 delivered, 2 returned, 3 `IN_TRANSIT`, 1 `UNKNOWN` | Compute courier KPIs | Delivery rate `80.0%`; `dataCompleteness.isComplete = false` | `P1` |
| `TEST-069` | `MOD-012` | Integration | Client blocked from staff/profitability reports | `CLIENT_OWNER` Tenant A | Call `/reports/staff`, `/finance/profitability`, Tenant B export download | All return `403` / `404` | `P0` |
| `TEST-070` | `MOD-012` | Integration | Async UTF-8 BOM Bangla CSV export | Order with Bangla customer/product text | Run `ReportExportProcessor` & download from MinIO | Valid UTF-8 BOM CSV with intact Bangla characters | `P1` |
| `TEST-071` | `MOD-012` | Frontend | Data completeness banner & date filter | Tenant with `UNKNOWN` shipment | Load `/app/reports/courier` | Displays amber warning banner + timezone badge | `P1` |
| `TEST-072` | `MOD-012` | E2E | Trigger async XLSX export -> notify -> download | Authenticated Ops Mgr | Request export -> wait notification -> fetch signed URL | File downloads cleanly; expired URL rejected | `P1` |
| `TEST-073` | `MOD-013` | Unit | Issued invoice immutability & adjustment math | Invoice `ISSUED` total `1450000` | Attempt line edit; apply `200000` credit note | Edit rejected `422`; net receivable becomes `1250000` | `P0` |
| `TEST-074` | `MOD-013` | Unit | Payroll net pay & maker-checker check | Salary record & expense | Compute `base + bonus - deduction`; self-approve expense | Net exact; self-approval rejected | `P0` |
| `TEST-075` | `MOD-013` | Integration | Idempotent SSLCommerz IPN & validation | Issued invoice `1450000`; mocked SSLCommerz `VALID` | POST identical IPN callback twice | `amount_paid_minor` credited once (`1450000`), invoice `PAID` | `P0` |
| `TEST-076` | `MOD-013` | Integration | Platform finance hidden from clients & suspended self-cure | `CLIENT_OWNER` with `SUSPENDED` sub | Call `GET /expenses`, then `POST /invoices/:id/pay` | `/expenses` returns `403`; `/pay` succeeds | `P0` |
| `TEST-077` | `MOD-013` | Frontend | Manual MFS proof reconcile & PDF view | Finance Manager | Upload/reconcile bKash TxID in `/app/finance/payments` | Invoice status updates to `PAID`, PDF opens | `P1` |
| `TEST-078` | `MOD-013` | E2E | Renewal invoice -> SSLCommerz IPN -> MRR update | Expiring subscription | Run billing cron -> mock gateway validate -> inspect MRR | Invoice `PAID`, subscription renewed, COD excluded from MRR | `P0` |
| `TEST-079` | `MOD-014` | Unit | CAC zero-conversion & attribution safety | Campaign with `0` converted leads | Compute `CacAnalyticsService` | Returns `cacMinor: null` (no `NaN`/`Infinity`) | `P1` |
| `TEST-080` | `MOD-014` | Unit | Consent revocation precedence | Grant followed by `revoked_at` | Query publish eligibility | Returns `false` (`Do Not Publish`) | `P1` |
| `TEST-081` | `MOD-014` | Integration | Sales Agent blocked from client end-customer PII | `SALES_AGENT` token | Call `GET /customers` & `GET /orders` | Returns `403 PERMISSION_DENIED` | `P0` |
| `TEST-082` | `MOD-014` | Integration | Referral reward triggers on paid invoice | Pending referral linked to converted tenant | Mark referred tenant's 1st invoice `PAID` | Referral transitions `PENDING -> ELIGIBLE` | `P2` |
| `TEST-083` | `MOD-014` | Frontend | Campaigns table & missing UTM label | Mixed attributed & unattributed leads | Render `/app/marketing/campaigns` | Shows unattributed count explicitly without guessing | `P2` |
| `TEST-084` | `MOD-014` | E2E | Campaign -> Lead -> Convert -> Pay -> CAC update | Sales + Finance | Complete acquisition lifecycle | CAC & referral status reflect accurately | `P1` |
| `TEST-085` | `MOD-015` | Unit | Quiet hours overnight wrap (`23:00–08:00`) | User pref `23:00`–`08:00` BST | Evaluate standard vs `CRITICAL` notification at `01:30 BST` | Standard deferred/suppressed; `CRITICAL` delivered | `P1` |
| `TEST-086` | `MOD-015` | Unit | Template HTML escaping & PII subject guard | Notification variables `{ customerName, phone }` | Render email subject & push preview | Escapes `<script>`; rejects template placing phone in subject | `P0` |
| `TEST-087` | `MOD-015` | Integration | Notification `dedup_key` uniqueness | Identical event emitted twice | Dispatch with same `dedup_key` | Only 1 `notifications` row created | `P1` |
| `TEST-088` | `MOD-015` | Integration | Provider SMTP failure non-blocking | Mailpit stopped / SMTP error | Create order triggering order-alert notification | Order commits cleanly; delivery logged `FAILED` | `P0` |
| `TEST-089` | `MOD-015` | Frontend | Live bell badge & mark-all-read | Connected Socket.IO client | Emit `notifications.created` | Bell counter increments immediately; Mark Read clears | `P1` |
| `TEST-090` | `MOD-015` | E2E | Task assigned -> In-App + Mailpit localized email | Mailpit running | Assign task to Bangla-locale user | In-app bell + Bangla email arrive without phone PII | `P1` |
| `TEST-091` | `MOD-016` | Unit | Workflow loop guard (`maxDepth = 5`) | Cyclic workflow trigger | Run recursive evaluation | Stops cleanly at `depth = 5` with `LOOP_GUARD_ABORT` | `P0` |
| `TEST-092` | `MOD-016` | Unit | AI PII redactor before LLM call | Thread with `+8801712345678`, email, street address | Execute `PiiRedactorService.redact()` | All phone/email/address spans replaced with placeholders | `P0` |
| `TEST-093` | `MOD-016` | Integration | Active workflow immutability | Active workflow v1 | Attempt `PATCH` on v1; activate v2 | `PATCH` fails `422`; activating v2 archives v1 | `P1` |
| `TEST-094` | `MOD-016` | Integration | AI opt-in enforcement & outage fallback | `ai_enabled = false`, then `true` + LLM timeout | Call `API-068` | Disabled -> `403`; Timeout -> graceful fallback without Inbox error | `P0` |
| `TEST-095` | `MOD-016` | Frontend | AI draft disclaimer & non-auto-send | `ai_enabled = true` | Click "Suggest AI Reply" in Inbox | Inserts editable text tagged AI-generated; never auto-sends | `P0` |
| `TEST-096` | `MOD-016` | E2E | Trigger workflow -> run steps -> DLQ retry | Active workflow | Trigger matching event -> fail step -> retry in runs UI | Step completes & logs recorded | `P1` |
| `TEST-097` | `MOD-017` | Unit | KB search excludes `RETIRED` & filters scope | Published & Retired articles | Build KB search query | `RETIRED` excluded; `INTERNAL_ONLY` hidden from client | `P0` |
| `TEST-098` | `MOD-017` | Unit | Markdown XSS sanitization | Article body with `<script>alert(1)</script>` | Render sanitized output | Script tag stripped | `P0` |
| `TEST-099` | `MOD-017` | Integration | Client blocked from `INTERNAL_ONLY` SOP | Internal SOP article ID | Client user calls `GET /knowledge/articles/:id` | Returns `403` / `404` | `P0` |
| `TEST-100` | `MOD-017` | Integration | SOP v2 resets acknowledgment requirement | Employee acknowledged v1 | Publish v2 with `requiresAcknowledgment=true` | `userAcknowledgedCurrentVersion` becomes `false` | `P1` |
| `TEST-101` | `MOD-017` | Frontend | Inbox sidebar KB quick-insert | Active conversation + KB article | Search KB inside Inbox drawer & insert snippet | Inserts clean text into composer | `P1` |
| `TEST-102` | `MOD-017` | E2E | Publish SOP -> Staff Acknowledges -> Compliance View | Ops Mgr & Executive | Publish mandatory SOP -> Exec clicks Acknowledge | Compliance report reflects 100% acknowledged | `P1` |
| `TEST-103` | `MOD-018` | Unit | AES-256-GCM encryption & blind index | Key v1 + pepper | Encrypt/decrypt PII; compute search hash | Round-trips accurately; Tenant A != Tenant B hash | `P0` |
| `TEST-104` | `MOD-018` | Unit | Audit redactor removes sensitive keys | Payload `{ password, token, phone }` | Run `AuditService.sanitize()` | Sensitive fields replaced with `[REDACTED]` | `P0` |
| `TEST-105` | `MOD-018` | Integration | PostgreSQL `audit_logs` immutability | App DB role `operix_app` | Execute `UPDATE` and `DELETE` on `audit_logs` | Rejected by PostgreSQL permission check | `P0` |
| `TEST-106` | `MOD-018` | Integration | Refresh token reuse family revocation | Used refresh token `t1` in `family_1` | Replay `t1` at `/auth/refresh` | Revokes `family_1` + session + inserts `security_events` | `P0` |
| `TEST-107` | `MOD-018` | Frontend | Privileged TOTP MFA challenge screen | `PLATFORM_OWNER` account | Login -> enter invalid then valid 6-digit TOTP | Blocks dashboard until valid TOTP entered | `P0` |
| `TEST-108` | `MOD-018` | E2E | Data Deletion maker-checker anonymization | Customer with orders & invoices | Client requests deletion -> Admin approves -> worker runs | PII wiped cleanly; order/invoice accounting preserved | `P0` |
| `TEST-109` | `MOD-019` | Unit | Ticket SLA pause/resume state logic | Ticket transitions to `WAITING_ON_CLIENT` | Transition to `WAITING_ON_CLIENT`, then client reply | Logs `sla_events(PAUSED)` then `RESUMED` | `P1` |
| `TEST-110` | `MOD-019` | Unit | Support internal-note DTO filter | Ticket with public + internal messages | Serialize for client user | `isInternalNote=true` excluded 100% | `P0` |
| `TEST-111` | `MOD-019` | Integration | Cross-tenant ticket read isolation | Ticket in Tenant A | Client B requests `GET /tickets/:id` | Returns `403` / `404` | `P0` |
| `TEST-112` | `MOD-019` | Integration | Client posting `isInternalNote=true` denied | Client Owner in Tenant A | `POST /tickets/:id/messages` with `isInternalNote: true` | Returns `403 PERMISSION_DENIED` | `P0` |
| `TEST-113` | `MOD-019` | Frontend | CSAT widget post-resolution submission | Resolved ticket in `/portal` | Select 5 stars + comment -> submit | Saves rating once and disables duplicate submit | `P1` |
| `TEST-114` | `MOD-019` | E2E | Client ticket -> Staff internal note + reply -> Resolve -> CSAT | Client + Support Agent | Full ticket journey | Client never sees internal note; CSAT saved | `P0` |
| `TEST-115` | `MOD-020` | Unit | Feature flag tenant override precedence | Global `false`, Tenant A `true` | Evaluate `isEnabled('sms_enabled', tenantA vs B)` | `true` for Tenant A, `false` for Tenant B | `P1` |
| `TEST-116` | `MOD-020` | Unit | App readiness vs external provider health | PG/Redis UP; Meta API DOWN | Compute `/health/ready` vs `/admin/health` | `/health/ready` returns `200`; `/admin/health` shows Meta `DEGRADED` | `P0` |
| `TEST-117` | `MOD-020` | Integration | Non-admin blocked from `/admin/*` | `OPERATIONS_MANAGER` & `CLIENT_OWNER` | Request `/admin/jobs/failures`, `/admin/webhooks` | Returns `403 PERMISSION_DENIED` | `P0` |
| `TEST-118` | `MOD-020` | Integration | Webhook replay refuses unsigned events | `webhook_events` with `signature_valid=false` | Call `POST /admin/webhooks/:id/replay` | Rejected `422` (`SIGNATURE_INVALID`) | `P0` |
| `TEST-119` | `MOD-020` | Frontend | DLQ retry dialog enforces reason | Dead-lettered job in `/platform/jobs` | Try submitting empty or 3-char reason | Submit disabled until >=10 char reason entered | `P1` |
| `TEST-120` | `MOD-020` | E2E | Job DLQ failure -> Inspect -> Reasoned Retry -> Resolved | Trigger worker job exhaustion | Inspect `/platform/jobs` -> retry with reason -> verify audit | Job succeeds & `platform.job_retried` audited | `P0` |

---

## 3. Cross-Cutting Security, Reliability & Non-Functional Tests (`TEST-121` – `TEST-140`)

| ID | Category | Scenario & Expected Result | Priority | Phase |
|---|---|---|---|---|
| `TEST-121` | Security / RLS | Automated `pg_policies` introspection fails CI if ANY `TENANT_SCOPED` table lacks `FORCE ROW LEVEL SECURITY` | `P0` | `PHASE-02`/`20` |
| `TEST-122` | Security / Auth | `FINANCE_MANAGER` calling `POST /conversations/:id/messages` returns `403 PERMISSION_DENIED` | `P0` | `PHASE-06`/`21` |
| `TEST-123` | Security / Files | Spoofed `.jpg` file containing HTML/XSS bytes rejected by magic-byte check; expired signed R2 URL returns `403` | `P0` | `PHASE-06`/`20` |
| `TEST-124` | Security / API Keys | Tenant A `opx_live_*` Bearer API key fails `403` when accessing Tenant B `X-Tenant-Id` | `P0` | `PHASE-20` |
| `TEST-125` | Reliability / Outbox | Simulate temporary Redis disconnect during `POST /orders`; `outbox_events` recovers automatically on reconnect | `P0` | `PHASE-02`/`21` |
| `TEST-126` | Reliability / Isolation | Notification SMTP failure during Order confirm never rolls back order transaction (`notifications` isolated) | `P0` | `PHASE-19`/`21` |
| `TEST-127` | Reliability / DLQ | Worker exhausting max attempts persists sanitized error record to `job_failures` (`DEAD_LETTERED`) | `P0` | `PHASE-18`/`21` |
| `TEST-128` | Reliability / Shutdown | Send `SIGTERM` to `apps/worker` during active job -> completes active job up to 25s before exit | `P1` | `PHASE-21` |
| `TEST-129` | Security / Logs | Trigger 422/500 errors containing password, Bearer token, Meta secret, and buyer phone -> zero plaintext in Pino logs | `P0` | `PHASE-20` |
| `TEST-130` | Security / Headers | API & Next.js responses include `X-Content-Type-Options: nosniff`, `HSTS`, `X-Frame-Options: DENY` (main app) | `P1` | `PHASE-20` |
| `TEST-131` | Security / Deps | `pnpm audit --audit-level=high` reports 0 unmitigated High/Critical vulnerabilities | `P0` | `PHASE-21` |
| `TEST-132` | Performance / k6 | k6 200 concurrent staff reads across Inbox/Orders -> p95 `< 500 ms`, error rate `< 0.1%` | `P1` | `PHASE-20` |
| `TEST-133` | Performance / Webhooks | k6 burst 50 req/s Meta webhooks -> ingestion ack p95 `< 250 ms` without dropping events | `P1` | `PHASE-20` |
| `TEST-134` | Performance / Realtime | Multi-instance Socket.IO (`@socket.io/redis-adapter`) delivers message API1 -> WS2 in `< 3s` (p95 `< 500 ms`) | `P0` | `PHASE-19`/`20` |
| `TEST-135` | Database / Drift | `drizzle-kit check` + fresh DB migration (`0001`..`0020`) + seed runs cleanly in `< 15s` | `P0` | `PHASE-21` |
| `TEST-136` | Accessibility | Playwright `@axe-core/playwright` across `/login`, `/app/inbox`, `/app/orders`, `/portal/dashboard`, `/platform/overview` reports 0 Critical/Serious WCAG 2.1 AA violations | `P1` | `PHASE-21` |
| `TEST-137` | Localization | `check-i18n.ts` verifies 100% key parity between `messages/en.json` & `messages/bn.json` + Bangla UI E2E | `P1` | `PHASE-21` |
| `TEST-138` | Operations / Restore | Live PG snapshot restore drill into isolated DB verifies row counts, RLS active, and login read check (`RPO/RTO` logged) | `P0` | `PHASE-22` |
| `TEST-139` | Operations / Smoke | Production deployment smoke suite verifies `/health/live`, `/health/ready`, R2 upload, WebSocket, and widget load | `P0` | `PHASE-22` |
| `TEST-140` | Operations / Billing | First live monthly billing + courier settlement cycle reconciles 100% with 0 COD/Operix revenue mixing | `P0` | `PHASE-23` |
