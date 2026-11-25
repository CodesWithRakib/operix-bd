# MOD-012 (`M12`) — Reports & Business Intelligence

**Execution Phase:** `PHASE-15` | **Requirements:** `REQ-067`–`REQ-072` | **Database Tables:** `DB-120`, Read models over `DB-039`, `041`, `045`, `046`, `054`, `057`, `066`, `070`, `076`, `078`, `079`, `089`, `096`, `099`

---

## 1. Module Purpose
Provides centralized, timezone-accurate operational, logistics, quality, workforce, product, and service-profitability analytics with asynchronous CSV/XLSX/PDF export delivery via short-lived private R2 signed URLs.

## 2. Business Objectives
- Ensure every stakeholder (Owner, Manager, Client) reads identical, auditable KPI definitions.
- Prevent seller COD/GMV merchandise totals from inflating Operix's own SaaS revenue metrics.

## 3. Actors & Permissions
- `PLATFORM_OWNER`, `OPERATIONS_MANAGER`, `FINANCE_MANAGER`: `PERM-078` (`reports.operations.read`), `PERM-079` (`reports.finance.read`), `PERM-080` (`reports.export`).
- `TEAM_LEAD`, `QA_REVIEWER`, `CLIENT_OWNER`, `CLIENT_MANAGER`: `PERM-078`, `PERM-080` (tenant-scoped operational reports).
- `CLIENT_FINANCE_VIEWER`: `PERM-079` (own subscription & courier settlement statements only).
- `OPERATIONS_EXECUTIVE`, `SALES_AGENT`: `OWN` performance summaries only.

## 4. Functional Requirements
- `REQ-067`: Canonical centralized KPI calculation definitions (`KpiDefinitionsService`).
- `REQ-068`: Consistent tenant timezone (`Asia/Dhaka` default) boundary alignment (`AT TIME ZONE tenant.timezone`) for daily/weekly/monthly buckets.
- `REQ-069`: Explicit separation between **Seller Merchandise Metrics** (Orders GMV, COD Collectible, Courier Net Settled) and **Operix Platform Financial Metrics** (MRR, Invoiced SaaS Revenue, Expenses, Client Contribution).
- `REQ-070`: Explicit badge/indicator flagging incomplete/unverified external data (e.g., `"3 shipments pending courier tracking sync"` or `"2 shipments in UNKNOWN state"`).
- `REQ-071`: Async BullMQ export pipeline (`report_exports`) supporting CSV, XLSX, and PDF without blocking HTTP event loop.
- `REQ-072`: Short-lived R2 signed download URLs (`15 min` TTL, 24h artifact expiry cleanup) with download audit log.

## 5. Detailed User Stories
- As a **Client Owner**, I export last month's Dhaka-timezone Delivered vs RTO Orders report to XLSX, receive an in-app notification when ready, and download via signed URL.
- As the **Platform Owner**, I inspect Client Contribution Profitability (`SaaS Invoiced Revenue - Allocated Staff Payroll Cost - Direct Expenses`) completely distinct from sellers' COD merchandise volume.

## 6. Complete User Workflows
1. **Sync Dashboard Query (`API-122`):** User chooses report + date range (`dateFrom`, `dateTo`, `groupBy`) -> backend converts `[dateFrom 00:00:00, dateTo 23:59:59.999]` in `tenants.timezone` to UTC bounds -> runs parameterized SQL aggregations inside RLS -> counts any `UNKNOWN` shipments or stale syncs into `dataCompleteness` metadata -> returns structured JSON.
2. **Async Export (`API-123`, `API-124`):** Caller requests `{ reportKey, format, filters }` -> inserts `report_exports` (`QUEUED`) -> enqueues `report-generation` job -> worker streams batched DB cursor into CSV/XLSX/PDF -> uploads to private R2 `tenants/{tenantId}/exports/{exportId}.{ext}` -> marks `READY`, `expires_at = NOW() + 24h`, emits notification -> caller hits `API-124` returning 15-min signed R2 GET URL.

### Canonical KPI Definitions (Single Source of Truth)
- **COD Confirmation Rate:** `(confirmed_verification_tasks / total_completed_verification_tasks) * 100`
- **Delivery Success Rate:** `(delivered_shipments / (delivered_shipments + returned_shipments)) * 100` (excludes `IN_TRANSIT` & `UNKNOWN`, both surfaced separately!)
- **First Response Time (FRT):** `elapsed_business_minutes` between `conversation.created_at` (first inbound customer message) and `conversation.first_response_at` under tenant SLA calendar.
- **Repeat Customer Rate:** `(customers with >= 2 non-cancelled orders in period / total ordering customers in period) * 100`.
- **Client Gross Contribution (Operix Internal Only):** `Operix Net Invoiced SaaS Revenue for Client - Allocated Staff Cost - Direct Client Expenses`.

## 7. Frontend Pages & Components
- `UI-044`–`048` `/app/reports/{operations,orders,courier,staff,clients}`, `UI-052` `/app/finance/profitability`, `UI-068` `/portal/reports`.

## 8. Backend Modules & Services
- `modules/reports/`: `reports.controller.ts`, `kpi-definitions.service.ts`, `reports-query.service.ts`, `report-export.service.ts`, `report-export.processor.ts`.

## 9. Database Entities & Relationships
- `DB-120` `report_exports` + read-only analytical queries/materialized summaries across operational tables.

## 10. API Endpoints
`API-122`–`API-124`.

## 11. Request DTOs
- `ReportQueryDto: { dateFrom: YYYY-MM-DD, dateTo: YYYY-MM-DD, groupBy?: 'day'|'week'|'month' }`
- `CreateExportDto: { reportKey, format: 'CSV'|'XLSX'|'PDF', filters }`

## 12. Response DTOs
- `ReportPayloadDto: { kpis, series[], dataCompleteness: { isComplete, warnings[] }, currency: 'BDT', timezone }`
- `ReportExportDto: { id, status, format, downloadUrl?, expiresAt? }`

## 13. Validation Rules
- `dateTo >= dateFrom` and max query window `366 days` (larger ranges require async export).
- Export rate limit `HEAVY_EXPORT` (`10 / 10m`).

## 14. Business Rules
- Client users NEVER access `staff` utilization or Operix `profitability` reports (`403`).
- Expired exports (`expires_at < NOW()`) return `410`/`422` and R2 lifecycle / cleanup worker deletes files after 24h.

## 15. State Transitions
- `report_exports`: `QUEUED` -> `PROCESSING` -> `READY` -> `EXPIRED`; `PROCESSING` -> `FAILED`.

## 16. Error & Edge Cases
- Large export (>100k rows) streamed cleanly via PG cursor + Node stream so worker memory stays bounded (`< 256 MB`).
- Missing external courier sync -> `dataCompleteness.isComplete = false` with explicit warning banner on screen and in PDF/CSV header.

## 17. Loading, Empty, Success & Failure UI States
- Chart skeletons; "No activity in selected date range" empty card; live toast + Exports Drawer showing progress `QUEUED -> READY -> Download`.

## 18. Notifications & Events
- `reports.export_ready` (in-app + email optional).

## 19. Background Jobs
- `report-generation` (`report.export`) + nightly cleanup purging expired `report_exports` files from R2.

## 20. Security & Tenant-Isolation Requirements
- RLS scopes all queries; signed R2 URLs expire in 15 min; `report_exports` checks `tenant_id` AND `requested_by` or tenant admin permission before issuing download URL.

## 21. Audit Logging Requirements
- Audited: `reports.export_requested`, `reports.export_downloaded`.

## 22. Unit Tests
- `TEST-067` (Unit): `KpiDefinitionsService` computes Dhaka timezone boundaries (`UTC+6`) accurately across midnight boundaries (`23:55 BST` vs `00:05 BST`).
- `TEST-068` (Unit): Delivery Success Rate excludes `IN_TRANSIT` & `UNKNOWN` and computes `dataCompleteness` warnings accurately.

## 23. Integration Tests
- `TEST-069` (Integration): Client user calling `/reports/staff` or `/finance/profitability` receives `403 PERMISSION_DENIED`; Tenant A export cannot be downloaded by Tenant B (`404`/`403`).
- `TEST-070` (Integration): Async `report-generation` job produces valid UTF-8 BOM CSV (preserving Bangla text cleanly in Excel) and stores file in R2/MinIO.

## 24. E2E Tests
- `TEST-071` (Frontend): Date filter + incomplete provider warning banner renders correctly.
- `TEST-072` (E2E): Generate async XLSX report -> poll/receive notification -> download valid file via signed URL.

## 25. Acceptance Criteria
- Centralized KPI definitions; consistent tenant timezone; async large exports; expiring signed URLs; incomplete data labeled; COD vs Operix revenue separated.

## 26. Dependencies on Other Modules
- Reads from `MOD-002`–`010`, `MOD-013`; uses `MOD-015` & `MOD-018` (R2).

## 27. External Integration Dependencies
- Cloudflare R2 (MinIO local) for export file storage.

## 28. Definition of Done
- `DB-120` migrated, KPI definitions service documented & unit-tested, async export worker + `UI-044`–`048`/`068` complete, `TEST-067`–`072` green.
