# PHASE-15 — Analytics & Business Intelligence

### A. Phase Overview
- **Objective:** Implement `MOD-012` (Reports & Business Intelligence): centralized KPI definitions (`KpiDefinitionsService`), timezone-consistent analytical queries (`Asia/Dhaka`), explicit data-completeness labeling for pending external syncs, strict segregation of seller COD GMV vs Operix SaaS revenue, and asynchronous BullMQ CSV/XLSX/PDF export generation delivered via expiring R2 signed URLs.
- **Business Value:** Gives owners, managers, and seller clients accurate, exportable operational visibility without locking up web API threads or leaking raw cross-tenant data.
- **Scope:** `DB-120`; `API-122`–`API-124`; `UI-006`, `UI-044`–`UI-048`, `UI-068`.
- **Dependencies:** `PHASE-06`, `PHASE-09`, `PHASE-10`, `PHASE-11`, `PHASE-14`.
- **Expected Deliverables:** Unified `/app/reports/*` suite + Staff Owner Dashboard KPIs + async streaming CSV/XLSX/PDF exporter (`report_exports`) + `dataCompleteness` warnings.
- **Estimated Complexity:** Medium-High (SQL aggregation performance + streaming exports).
- **External Blockers:** None (uses Cloudflare R2 / MinIO local).

### B. Exact Implementation Scope
- **Must Be Implemented:** Centralized KPI query services (`orders`, `cod`, `courier`, `inbox`, `sla`, `qa`, `workforce`, `products`), `AT TIME ZONE tenant.timezone` aggregation buckets, `dataCompleteness` counter flagging `UNKNOWN` shipments or unsynced provider states, `report_exports` async BullMQ worker using PG cursor streaming + `exceljs`/`pdfkit` + UTF-8 BOM CSV for Bangla Excel compatibility, 15-min R2 signed download URLs, and 24h cleanup job.
- **Must NOT Be Implemented:** Mixing seller merchandise COD value into Operix platform MRR/contribution (handled strictly separate from `PHASE-16` finance metrics).
- **Reuses:** `TenantDbService`, `StorageService`, `NotificationsService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-16` (Finance P&L reports plug cleanly into `MOD-012`), `PHASE-17` (Client Portal reports tab), `PHASE-20` (Query `EXPLAIN ANALYZE` tuning).

### C. Backend Tasks
1. Implement `ReportsModule`:
   - `KpiDefinitionsService`: documents and implements exact canonical formulas (`MOD-012` §6).
   - `ReportsQueryService`: executes tenant-scoped SQL aggregations using composite indexes (`(tenant_id, created_at DESC)`), applies `AT TIME ZONE` cleanly, returns `dataCompleteness: { isComplete, warnings[] }`, enforces `366 days` max sync window and blocks client roles from `staff`/`profitability` reports (`403`).
   - `ReportExportService` & `ReportExportProcessor` (`report-generation` queue): streams cursor batches into CSV (UTF-8 BOM), XLSX, or PDF, uploads to private R2 `tenants/{tenantId}/exports/{id}.{ext}`, sets `expires_at = NOW() + 24h`, emits `reports.export_ready` notification.
   - `GET /reports/exports/:exportId` (`API-124`): checks ownership + expiry, returns 15-min signed R2 GET URL, logs `reports.export_downloaded`.

### D. Frontend Tasks
1. Upgrade `UI-006` (`/app/dashboard`) with real dynamic KPI cards, trends, alert rail, and click-through links to filtered views.
2. Build `UI-044`–`UI-048` (`/app/reports/{operations,orders,courier,staff,clients}`) with date-range picker, timezone indicator badge, incomplete-data amber warning banner, clean flat charts, and Async Export Drawer polling/receiving download links.
3. Wire `UI-068` (`/portal/reports`) tenant-scoped subset.

### E. Database Tasks
1. **Migration `0015_report_exports.sql`:** Create `DB-120` (`report_exports`) with dual-scope RLS and index `(tenant_id, requested_by, created_at DESC)`. Verify composite reporting indexes across `orders`, `shipments`, `conversations`.

### F. Integration Tasks
- **Ready to Implement:** Local MinIO / Cloudflare R2 private exports.

### G. Testing Tasks
- **Unit (`TEST-067`, `068`):** Dhaka midnight rollover (`23:55 BST` vs `00:05 BST` next day) groups into correct calendar dates; Delivery Success Rate excludes `IN_TRANSIT` & `UNKNOWN` and surfaces warnings.
- **Integration (`TEST-069`, `070`):**
  - Client role calling `/reports/staff` returns `403`.
  - Tenant B user trying to download Tenant A `exportId` receives `403`/`404`.
  - Expired export (`expires_at < NOW()`) rejects signed URL issuance.
  - Bangla product/customer names render intact in UTF-8 BOM CSV output.
- **Frontend & E2E (`TEST-071`, `072`):** Generate async export -> wait/receive notification -> download valid file.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/reports/{reports.module.ts, reports.controller.ts, kpi-definitions.service.ts, reports-query.service.ts, report-export.service.ts, report-export.processor.ts}
apps/web/src/features/reports/{api/*, components/{kpi-card.tsx, report-charts.tsx, export-drawer.tsx, data-completeness-banner.tsx}}
```

### I. Acceptance Criteria
1. Centralized KPI definitions match documentation formulas 1:1.
2. Tenant timezone (`Asia/Dhaka`) applied consistently across every aggregation.
3. Large exports run asynchronously without HTTP timeout and expire cleanly via private signed R2 URLs.

### J. Definition of Done
- [ ] `DB-120` migrated with RLS.
- [ ] `API-122`–`124` implemented & Swagger documented.
- [ ] UTF-8 BOM CSV, XLSX, and PDF exports verified.
- [ ] `UI-006`, `UI-044`–`048`, `UI-068` complete (`bn`/`en`, all 5 UI states).
- [ ] `TEST-067`–`072` passing.

### K. Handoff to `PHASE-16`
- **Available:** Reporting framework, PDF generation helper, async export queue.
- **Must Remain Stable:** Segregation of `orders`/`courier_settlements` GMV from Operix SaaS billing metrics.
- **Next Prerequisites:** Usage data (`usage_records`) & subscription renewals ready for Invoicing & Finance (`PHASE-16`).
