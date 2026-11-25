# Requirement Traceability Matrix (RTM)

**Coverage:** `REQ-001`–`REQ-120` across all 20 Modules (`MOD-001`–`MOD-020`), Database Tables (`DB-001`–`DB-124`), API Endpoints (`API-001`–`API-154`), UI Screens (`UI-001`–`UI-086`, `WIDGET-001`), Test Cases (`TEST-001`–`TEST-140`), and Phases (`PHASE-00`–`PHASE-23`).

| Req ID | Module | Requirement Summary | API Endpoint(s) | UI Screen(s) | DB Table(s) | Test Case(s) | Phase |
|---|---|---|---|---|---|---|---|
| `REQ-001` | `MOD-001` | Lead CRUD & 8 pipeline stages | `API-014`–`017` | `UI-007`, `UI-009` | `DB-021`, `DB-022` | `TEST-002`, `006` | `PHASE-04` |
| `REQ-002` | `MOD-001` | BD phone/handle duplicate warning | `API-015` | `UI-007` | `DB-022` | `TEST-001`, `005` | `PHASE-04` |
| `REQ-003` | `MOD-001` | Sales Agent `ASSIGNED`/`OWN` scope | `API-014`, `016`–`018` | `UI-007`, `UI-008` | `DB-022` | `TEST-003` | `PHASE-04` |
| `REQ-004` | `MOD-001` | Lead activities, demos, lost reasons | `API-017`, `019` | `UI-008` | `DB-023` | `TEST-002`, `006` | `PHASE-04` |
| `REQ-005` | `MOD-001` | Proposals & contract references | `API-022`, `023` | `UI-010`, `UI-011` | `DB-024`, `DB-025` | `TEST-006` | `PHASE-04` |
| `REQ-006` | `MOD-001` | Atomic idempotent WON->Tenant convert | `API-020` | `UI-008` | `DB-022`, `007`, `026`, `036` | `TEST-004`, `006` | `PHASE-04` |
| `REQ-007` | `MOD-002` | Tenant profile, policies, hours, holidays | `API-028`–`031` | `UI-013`, `073`, `075` | `DB-007`, `009`–`011`, `026` | `TEST-011` | `PHASE-04` |
| `REQ-008` | `MOD-002` | Onboarding checklist activation gate | `API-032`, `033` | `UI-014` | `DB-027`, `DB-028` | `TEST-007`, `012` | `PHASE-04` |
| `REQ-009` | `MOD-002` | Versioned service agreement acceptance | `API-034` | `UI-014`, `073` | `DB-029` | `TEST-011`, `012` | `PHASE-04` |
| `REQ-010` | `MOD-002` | Configurable plans & sub lifecycle | `API-035`–`039` | `UI-016`, `017`, `070` | `DB-034`–`037` | `TEST-012` | `PHASE-04`/`16` |
| `REQ-011` | `MOD-002` | Append-only usage metering & warnings | `API-037` | `UI-017`, `070` | `DB-038` | `TEST-008`, `009` | `PHASE-04` |
| `REQ-012` | `MOD-002` | Server-side entitlement enforcement | All Tenant APIs | `UI-070` | `DB-035`, `036` | `TEST-010` | `PHASE-04` |
| `REQ-013` | `MOD-003` | 3-panel Unified Inbox & filters/tags | `API-056`–`062`, `067` | `UI-020`–`023` | `DB-054`–`057`, `060` | `TEST-017` | `PHASE-06` |
| `REQ-014` | `MOD-003` | Signed, deduplicated webhook ingestion | `API-045`, `046` | `UI-015`, `082` | `DB-047`–`049` | `TEST-014`, `015` | `PHASE-07` |
| `REQ-015` | `MOD-003` | Queued outbound & distinct delivery states | `API-063`, `064` | `UI-023` | `DB-057`, `058` | `TEST-017` | `PHASE-06` |
| `REQ-016` | `MOD-003` | Meta 24h window, `HUMAN_AGENT`, WA templates | `API-042`, `043`, `063` | `UI-015`, `023`, `074` | `DB-047`, `054`, `057` | `TEST-013` | `PHASE-07` |
| `REQ-017` | `MOD-003` | Private internal notes isolation | `API-065`, `066` | `UI-023` | `DB-059` | `TEST-016`, `017` | `PHASE-06` |
| `REQ-018` | `MOD-003` | Website Live Chat embeddable widget | `API-047`–`050` | `WIDGET-001`, `UI-074` | `DB-050`, `051` | `TEST-018` | `PHASE-08` |
| `REQ-019` | `MOD-004` | Manual, Inbox & CSV order creation | `API-078`–`081` | `UI-023`, `026`, `027`, `063` | `DB-066` | `TEST-023`, `024` | `PHASE-09` |
| `REQ-020` | `MOD-004` | Server-side BDT poysha order totals | `API-079`, `082` | `UI-026`, `063` | `DB-066`, `067` | `TEST-019` | `PHASE-09` |
| `REQ-021` | `MOD-004` | Immutable item & address snapshots | `API-079`, `081` | `UI-027`, `063` | `DB-066`, `067` | `TEST-022` | `PHASE-09` |
| `REQ-022` | `MOD-004` | Strict 12-status order state machine | `API-083` | `UI-027` | `DB-066`, `068` | `TEST-020` | `PHASE-09` |
| `REQ-023` | `MOD-004` | Idempotency & recent duplicate warning | `API-079` | `UI-026` | `DB-017`, `066` | `TEST-021` | `PHASE-09` |
| `REQ-024` | `MOD-004` | Approval-gated cancel & stock release | `API-084`–`086` | `UI-027`, `061` | `DB-033`, `065`, `068`, `069` | `TEST-024` | `PHASE-09` |
| `REQ-025` | `MOD-005` | Auto COD task queue & assignment | `API-087`, `088` | `UI-028` | `DB-070` | `TEST-029`, `030` | `PHASE-10` |
| `REQ-026` | `MOD-005` | Client verification scripts & context | `API-087` | `UI-028` | `DB-026`, `070`, `110` | `TEST-029` | `PHASE-10` |
| `REQ-027` | `MOD-005` | Immutable call attempt outcomes | `API-089` | `UI-028`, `027` | `DB-071` | `TEST-027`, `030` | `PHASE-10` |
| `REQ-028` | `MOD-005` | Callback schedules & max-attempt escalate | `API-089`, `090` | `UI-028` | `DB-070`, `072` | `TEST-026`, `028` | `PHASE-10` |
| `REQ-029` | `MOD-005` | Neutral explainable delivery risk flags | `API-087` | `UI-028` | `DB-070`, `052` | `TEST-025` | `PHASE-10` |
| `REQ-030` | `MOD-005` | Voice recording disabled by default | `API-030` | `UI-013` | `DB-009` | `TEST-027` | `PHASE-10` |
| `REQ-031` | `MOD-006` | Encrypted courier accounts & pickup stores | `API-091`–`093` | `UI-029` | `DB-073`–`075` | `TEST-031`, `036` | `PHASE-11` |
| `REQ-032` | `MOD-006` | Idempotent single & bulk preflight booking | `API-094`–`096` | `UI-029` | `DB-076` | `TEST-033`, `035` | `PHASE-11` |
| `REQ-033` | `MOD-006` | Explicit `UNKNOWN` & reconcile before retry | `API-095`, `098` | `UI-029`, `030` | `DB-076` | `TEST-032`, `034` | `PHASE-11` |
| `REQ-034` | `MOD-006` | Normalized tracking webhooks & polls | `API-097`, `153` | `UI-030`, `066` | `DB-077`, `049` | `TEST-031`, `036` | `PHASE-11` |
| `REQ-035` | `MOD-006` | Failed delivery & RTO routing | `API-097`, `099`, `153` | `UI-029`, `030` | `DB-076`, `066`, `052` | `TEST-036` | `PHASE-11` |
| `REQ-036` | `MOD-006` | Segregated COD courier settlements | `API-100` | `UI-029`, `066` | `DB-078` | `TEST-036`, `140` | `PHASE-11` |
| `REQ-037` | `MOD-007` | Return/exchange requests & R2 photos | `API-101`–`103` | `UI-031`, `032`, `067` | `DB-079`–`081` | `TEST-038`, `041` | `PHASE-11` |
| `REQ-038` | `MOD-007` | Distinct return & client approval workflow | `API-104`, `139` | `UI-032`, `061`, `067` | `DB-082`, `033` | `TEST-041`, `042` | `PHASE-11` |
| `REQ-039` | `MOD-007` | Pickup & receipt condition / restock | `API-105` | `UI-032` | `DB-079`, `080`, `065` | `TEST-040` | `PHASE-11` |
| `REQ-040` | `MOD-007` | Server eligible refund & override perm | `API-106` | `UI-032` | `DB-083` | `TEST-037` | `PHASE-11` |
| `REQ-041` | `MOD-007` | Maker-checker refund approval/execution | `API-107` | `UI-032`, `061` | `DB-083` | `TEST-039`, `042` | `PHASE-11` |
| `REQ-042` | `MOD-007` | Linked replacement exchange orders | `API-108` | `UI-032` | `DB-084`, `066` | `TEST-042` | `PHASE-11` |
| `REQ-043` | `MOD-008` | Products, variants, images, masked cost | `API-069`–`073` | `UI-033`, `065` | `DB-061`–`064` | `TEST-046` | `PHASE-09` |
| `REQ-044` | `MOD-008` | Tenant SKU uniqueness & snapshot stability | `API-071`, `073` | `UI-033` | `DB-063`, `067` | `TEST-045`, `022` | `PHASE-09` |
| `REQ-045` | `MOD-008` | Stock counts & low-stock alerts | `API-070`, `074` | `UI-034`, `065` | `DB-063` | `TEST-047`, `048` | `PHASE-09` |
| `REQ-046` | `MOD-008` | Append-only reasoned inventory ledger | `API-074`, `075` | `UI-034` | `DB-065` | `TEST-048` | `PHASE-09` |
| `REQ-047` | `MOD-008` | Bulk CSV import + error CSV download | `API-076` | `UI-033` | `DB-062`, `063` | `TEST-043`, `044`, `047` | `PHASE-09` |
| `REQ-048` | `MOD-008` | Tenant-scoped catalog CSV export | `API-077` | `UI-033`, `065` | `DB-062`, `063` | `TEST-047` | `PHASE-09` |
| `REQ-049` | `MOD-009` | Employees, teams & staff-client assignments | `API-109`, `111`, `112` | `UI-035`, `036` | `DB-016`, `085`–`088` | `TEST-050`, `052` | `PHASE-13` |
| `REQ-050` | `MOD-009` | Shifts, attendance & audited corrections | `API-113`, `114` | `UI-037`, `038` | `DB-089`, `090` | `TEST-049` | `PHASE-13` |
| `REQ-051` | `MOD-009` | Leave requests & approval workflow | `API-115` | `UI-038` | `DB-091` | `TEST-049` | `PHASE-13` |
| `REQ-052` | `MOD-009` | Cross-module tasks & shift handover | `API-113`, `116`, `117` | `UI-037`, `039` | `DB-092`, `093` | `TEST-053` | `PHASE-13` |
| `REQ-053` | `MOD-009` | Quality-contextualized staff KPIs | `API-122` | `UI-047` | `DB-092`, `096` | `TEST-054`, `060` | `PHASE-13`/`15` |
| `REQ-054` | `MOD-009` | Instant session/task offboarding | `API-110` | `UI-035` | `DB-002`, `003`, `016`, `086` | `TEST-051`, `054` | `PHASE-03`/`13` |
| `REQ-055` | `MOD-010` | Immutable published QA checklist versions | `API-118` | `UI-040` | `DB-094`, `095` | `TEST-056` | `PHASE-14` |
| `REQ-056` | `MOD-010` | Automated QA sampling queues | `API-119` | `UI-040` | `DB-096` | `TEST-060` | `PHASE-14` |
| `REQ-057` | `MOD-010` | Read-only QA source inspection | `API-119` | `UI-041` | `DB-096`, `097` | `TEST-057`, `059` | `PHASE-14` |
| `REQ-058` | `MOD-010` | Rework task & employee acknowledgment | `API-119`, `120` | `UI-041` | `DB-092`, `096` | `TEST-058`, `060` | `PHASE-14` |
| `REQ-059` | `MOD-010` | Deterministic business-hours/holiday SLA | `API-121` | `UI-042` | `DB-010`, `011`, `098`, `099` | `TEST-055` | `PHASE-14` |
| `REQ-060` | `MOD-010` | SLA escalation & audited overrides | `API-154` | `UI-042`, `043` | `DB-099` | `TEST-060` | `PHASE-14` |
| `REQ-061` | `MOD-011` | Single-tenant scoped `/portal` shell | `API-040` | `UI-060`–`076` | `DB-008` | `TEST-061`, `063`, `065` | `PHASE-17` |
| `REQ-062` | `MOD-011` | Portal KPIs & note-stripped threads | `API-056`, `078`, `122` | `UI-060`, `062`–`067` | `DB-054`, `066`, `076`, `079` | `TEST-062`, `066` | `PHASE-17` |
| `REQ-063` | `MOD-011` | Portal catalog, channels, hours & team | `API-029`–`031`, `040`–`044` | `UI-065`, `069`, `073`–`075` | `DB-008`–`011`, `047`, `062` | `TEST-061`, `066` | `PHASE-17` |
| `REQ-064` | `MOD-011` | Portal Client Approvals center | `API-139` | `UI-061` | `DB-033` | `TEST-064`, `066` | `PHASE-17` |
| `REQ-065` | `MOD-011` | Portal subscription usage & invoice pay | `API-037`, `125`, `128` | `UI-070` | `DB-036`–`041` | `TEST-066`, `076` | `PHASE-17` |
| `REQ-066` | `MOD-011` | Client role PII & financial restrictions | `API-051`, `053` | `UI-064` | `DB-014`, `052` | `TEST-063`, `065` | `PHASE-17` |
| `REQ-067` | `MOD-012` | Centralized KPI formula engine | `API-122` | `UI-006`, `044`–`048` | Read models | `TEST-068` | `PHASE-15` |
| `REQ-068` | `MOD-012` | Consistent tenant timezone buckets | `API-122` | `UI-044`–`048`, `068` | `DB-007` | `TEST-067` | `PHASE-15` |
| `REQ-069` | `MOD-012` | COD GMV vs Operix revenue separation | `API-122` | `UI-049`, `052` | `DB-039`, `078` | `TEST-069`, `140` | `PHASE-15` |
| `REQ-070` | `MOD-012` | Incomplete external provider warning flags | `API-122` | `UI-046`, `071` | `DB-076` | `TEST-068`, `071` | `PHASE-15` |
| `REQ-071` | `MOD-012` | Async BullMQ CSV/XLSX/PDF exports | `API-123` | `UI-044`–`048`, `068` | `DB-120` | `TEST-070`, `072` | `PHASE-15` |
| `REQ-072` | `MOD-012` | Expiring private R2 export URLs | `API-124` | `UI-044`–`048`, `068` | `DB-120` | `TEST-069`, `072` | `PHASE-15` |
| `REQ-073` | `MOD-013` | Immutable issued invoices & credit notes | `API-125`–`127` | `UI-018`, `070` | `DB-039`, `040`, `042` | `TEST-073`, `077` | `PHASE-16` |
| `REQ-074` | `MOD-013` | Server-validated BD gateway & IPN | `API-128`, `129` | `UI-070` | `DB-041` | `TEST-075`, `078` | `PHASE-16` |
| `REQ-075` | `MOD-013` | Manual MFS/bank proof reconciliation | `API-130` | `UI-019` | `DB-041` | `TEST-077` | `PHASE-16` |
| `REQ-076` | `MOD-013` | Operix expenses with maker-checker | `API-131` | `UI-050` | `DB-043`–`045` | `TEST-074`, `076` | `PHASE-16` |
| `REQ-077` | `MOD-013` | Operix payroll salary records | `API-132` | `UI-051` | `DB-046` | `TEST-074`, `076` | `PHASE-16` |
| `REQ-078` | `MOD-013` | MRR, receivables & client contribution | `API-122` | `UI-049`, `052` | `DB-039`, `045`, `046` | `TEST-078`, `140` | `PHASE-16` |
| `REQ-079` | `MOD-014` | Acquisition campaigns & lead attribution | `API-024` | `UI-053` | `DB-030`, `031` | `TEST-083`, `084` | `PHASE-04` |
| `REQ-080` | `MOD-014` | Sales follow-up & demo sequences | `API-019` | `UI-008` | `DB-023` | `TEST-006` | `PHASE-04` |
| `REQ-081` | `MOD-014` | Referral partner attribution & rewards | `API-025` | `UI-054` | `DB-032` | `TEST-082` | `PHASE-04`/`16` |
| `REQ-082` | `MOD-014` | Honest conversion & CAC metrics | `API-122` | `UI-053` | `DB-030`, `031`, `022` | `TEST-079`, `081`, `084` | `PHASE-15` |
| `REQ-083` | `MOD-014` | Renewal & churn tracking pipeline | `API-037`, `039` | `UI-009`, `017` | `DB-036` | `TEST-012` | `PHASE-04` |
| `REQ-084` | `MOD-014` | Testimonial/logo consent records | `API-152` | `UI-054` | `DB-113` | `TEST-080` | `PHASE-04`/`20` |
| `REQ-085` | `MOD-015` | Multi-channel notification routing | `API-133` | `UI-059`, `072` | `DB-100`, `102` | `TEST-089`, `090` | `PHASE-19` |
| `REQ-086` | `MOD-015` | User preferences & quiet hours | `API-134` | `UI-059`, `076` | `DB-103` | `TEST-085` | `PHASE-19` |
| `REQ-087` | `MOD-015` | Localized `bn`/`en` notification templates | `API-133` | `UI-059` | `DB-101` | `TEST-086`, `090` | `PHASE-19` |
| `REQ-088` | `MOD-015` | Deduplication & separate delivery log | `API-133` | `UI-059` | `DB-100`, `102` | `TEST-087`, `088`, `126` | `PHASE-19` |
| `REQ-089` | `MOD-015` | PII-safe email subjects & push previews | `API-133` | - | `DB-101` | `TEST-086` | `PHASE-19` |
| `REQ-090` | `MOD-015` | BTRC SMS gating & PDPA opt-in check | `API-147`, `152` | `UI-084` | `DB-113`, `121` | `TEST-115` | `PHASE-19` |
| `REQ-091` | `MOD-016` | Immutable active workflow versions | `API-135` | `UI-055`, `056` | `DB-104`, `105` | `TEST-093` | `PHASE-12` |
| `REQ-092` | `MOD-016` | Run logs, `maxDepth=5` loop guard, DLQ | `API-136` | `UI-056` | `DB-106`, `107` | `TEST-091`, `096` | `PHASE-12` |
| `REQ-093` | `MOD-016` | Vendor-agnostic AI Inbox assistance | `API-068` | `UI-023` | `DB-108` | `TEST-094`, `095` | `PHASE-12` |
| `REQ-094` | `MOD-016` | Tenant AI opt-in & PII redaction | `API-030`, `068` | `UI-013`, `061` | `DB-009`, `033`, `108` | `TEST-092`, `094` | `PHASE-12` |
| `REQ-095` | `MOD-016` | Human review label; zero auto-send/refund | `API-068` | `UI-023` | `DB-108` | `TEST-095` | `PHASE-12` |
| `REQ-096` | `MOD-016` | Graceful AI outage manual fallback | `API-068` | `UI-023` | `DB-108` | `TEST-094` | `PHASE-12` |
| `REQ-097` | `MOD-017` | Categorized internal & tenant articles | `API-137` | `UI-057` | `DB-109`, `110` | `TEST-097`, `098` | `PHASE-12` |
| `REQ-098` | `MOD-017` | Versioned KB excluding retired docs | `API-137` | `UI-057` | `DB-110`, `111` | `TEST-097` | `PHASE-12` |
| `REQ-099` | `MOD-017` | Strict `INTERNAL_ONLY` vs `TENANT_SHARED` | `API-137` | `UI-057` | `DB-109`, `110` | `TEST-099` | `PHASE-12` |
| `REQ-100` | `MOD-017` | PostgreSQL FTS across Inbox & COD | `API-137` | `UI-023`, `028`, `057` | `DB-111` | `TEST-101` | `PHASE-12` |
| `REQ-101` | `MOD-017` | Mandatory employee SOP acknowledgments | `API-138` | `UI-057` | `DB-112` | `TEST-100`, `102` | `PHASE-12` |
| `REQ-102` | `MOD-017` | Content review expiry flagging | `API-137` | `UI-057` | `DB-110` | `TEST-102` | `PHASE-12` |
| `REQ-103` | `MOD-018` | Multi-layer tenant isolation & PG RLS | All APIs | All Surfaces | All `TENANT_SCOPED` | `TEST-121`, `063`, `052` | `PHASE-02`–`20` |
| `REQ-104` | `MOD-018` | Argon2id, token rotation, MFA, revocation | `API-001`–`013` | `UI-001`–`005`, `059` | `DB-001`–`006` | `TEST-106`, `107`, `051` | `PHASE-03` |
| `REQ-105` | `MOD-018` | AES-GCM PII/secrets + role PII masking | `API-051`, `053`, `151` | `UI-024`, `025`, `059` | `DB-048`, `052`, `074`, `115` | `TEST-103`, `124`, `129` | `PHASE-02`/`05`/`20` |
| `REQ-106` | `MOD-018` | Append-only redacted audit & sec logs | `API-142` | `UI-059`, `085`, `086` | `DB-019`, `020` | `TEST-104`, `105` | `PHASE-02`/`03` |
| `REQ-107` | `MOD-018` | Maker-checker data export & erasure | `API-143`, `152` | `UI-059` | `DB-113`, `114` | `TEST-108` | `PHASE-20` |
| `REQ-108` | `MOD-018` | Magic-byte upload check & private R2 | `API-064` | `UI-023`, `032`, `058` | `DB-058`, `081` | `TEST-123` | `PHASE-06`/`20` |
| `REQ-109` | `MOD-019` | Tenant-scoped support ticket creation | `API-140` | `UI-058`, `071` | `DB-116` | `TEST-111`, `114` | `PHASE-17` |
| `REQ-110` | `MOD-019` | Ticket assignment, escalate, entity links | `API-141` | `UI-058` | `DB-118`, `119` | `TEST-114` | `PHASE-17` |
| `REQ-111` | `MOD-019` | Strict separation of internal ticket notes | `API-140`, `141` | `UI-058`, `071` | `DB-117` | `TEST-110`, `112` | `PHASE-17` |
| `REQ-112` | `MOD-019` | Business-hours ticket SLA pause/resume | `API-141` | `UI-058` | `DB-099`, `116` | `TEST-109` | `PHASE-17` |
| `REQ-113` | `MOD-019` | Post-resolution client CSAT capture | `API-141` | `UI-071` | `DB-116` | `TEST-113`, `114` | `PHASE-17` |
| `REQ-114` | `MOD-019` | Ticket state & priority audit trail | `API-140`, `141` | `UI-058` | `DB-119`, `019` | `TEST-114` | `PHASE-17` |
| `REQ-115` | `MOD-020` | Global settings, plans, maintenance, flags | `API-036`, `147`, `150` | `UI-077`, `080`, `084` | `DB-034`, `121` | `TEST-115`, `117` | `PHASE-18` |
| `REQ-116` | `MOD-020` | Provider health & token telemetry | `API-144` | `UI-081` | `DB-047`, `122` | `TEST-116` | `PHASE-18` |
| `REQ-117` | `MOD-020` | Webhook event inspector & safe replay | `API-145` | `UI-082` | `DB-049` | `TEST-118` | `PHASE-18` |
| `REQ-118` | `MOD-020` | Queue/DLQ dashboard & reasoned retry | `API-146` | `UI-083` | `DB-123` | `TEST-119`, `120`, `127` | `PHASE-18` |
| `REQ-119` | `MOD-020` | Separated app vs external health probes | `API-144` | `UI-077` | `DB-122` | `TEST-116` | `PHASE-18` |
| `REQ-120` | `MOD-020` | Backup logs, restore drills, user/tenant admin | `API-026`, `035`, `148`, `149` | `UI-078`, `079`, `085` | `DB-001`, `007`, `124` | `TEST-117`, `138` | `PHASE-18`/`22` |
