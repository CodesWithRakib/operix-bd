# MOD-008 (`M08`) — Product Catalogue & Basic Inventory

**Execution Phase:** `PHASE-09` | **Requirements:** `REQ-043`–`REQ-048` | **Database Tables:** `DB-061`–`DB-065`

---

## 1. Module Purpose
Maintains each client seller's product catalogue, hierarchical categories, SKUs/variants, images, selling/cost pricing in BDT poysha, basic stock quantities with low-stock thresholds, an append-only inventory movement ledger, and safe CSV bulk import/export.

## 2. Business Objectives
- Give support agents accurate live product variants, prices, and stock availability inside Inbox & Order Entry.
- Prevent unlogged stock edits and preserve historic order item prices independently of catalog updates.

## 3. Actors & Permissions
- `CLIENT_OWNER`, `CLIENT_MANAGER`, `OPERATIONS_MANAGER`, `PLATFORM_OWNER`/`ADMIN`: `PERM-061`–`PERM-064`.
- `OPERATIONS_EXECUTIVE`, `TEAM_LEAD`, `CLIENT_STAFF`: `PERM-061` (Read), `PERM-063`/`064` only if granted; **cost price (`PERM-062`) hidden by default from junior staff**.

## 4. Functional Requirements
- `REQ-043`: Product, category, variant/SKU, image gallery, selling price, and `PERM-062`-restricted cost price.
- `REQ-044`: Tenant-scoped SKU uniqueness (`UQ(tenant_id, sku) WHERE deleted_at IS NULL`); soft-delete without breaking historical `order_items`.
- `REQ-045`: Stock counter + configurable `low_stock_threshold` triggering low-stock alerts.
- `REQ-046`: Append-only `inventory_movements` ledger for every change (`ORDER_RESERVE`, `ORDER_RELEASE`, `RETURN_RESTOCK`, `MANUAL_ADJUST`, `CSV_IMPORT`) requiring `reason`.
- `REQ-047`: Bulk CSV import (`API-076`) validating all rows, preventing partial corruption, and generating downloadable per-row error CSV.
- `REQ-048`: Tenant-scoped CSV export (`API-077`).

## 5. Detailed User Stories
- As a **Client Owner**, I upload a CSV of 120 clothing variants; 2 rows have duplicate SKUs, so the importer rejects the bad rows (or entire batch per validation mode) and lets me download an exact error CSV showing line numbers.
- As an **Operations Manager**, I adjust stock (`-3 Damaged in storage`) with a required reason and verify the immutable `inventory_movements` entry.

## 6. Complete User Workflows
1. **Manual Stock Adjustment (`API-074`):** Authorized actor submits `{ quantityDelta, reason }` -> `CatalogService.adjustStock()` runs inside transaction with `SELECT ... FOR UPDATE` on `product_variants` -> computes `balanceAfter = stockQuantity + quantityDelta` -> rejects if `balanceAfter < 0` -> updates `product_variants.stock_quantity` -> inserts `inventory_movements` + `audit_logs` -> if `balanceAfter <= low_stock_threshold`, emits `catalog.low_stock` notification.
2. **CSV Import (`API-076`):** Parse CSV -> validate headers and every row against Zod schema (`sellingPriceBdt` parsed accurately to integer poysha via decimal string multiplication, never float rounding bugs!) -> detect in-file & DB SKU conflicts -> either commit clean atomic batch or return `{ importedCount: 0, failedCount, errorReportUrl }` pointing to temporary signed R2 CSV detailing every row error.

## 7. Frontend Pages & Components
- `UI-033` `/app/operations/products`, `UI-034` `/app/operations/inventory`, `UI-065` `/portal/products`.

## 8. Backend Modules & Services
- `modules/catalog/`: `catalog.controller.ts`, `catalog.service.ts`, `catalog-import.service.ts`, `catalog.repository.ts`.

## 9. Database Entities & Relationships
- `DB-061` `product_categories`, `DB-062` `products`, `DB-063` `product_variants`, `DB-064` `product_images`, `DB-065` `inventory_movements`.

## 10. API Endpoints
`API-069`–`API-077`.

## 11. Request DTOs
- `CreateProductDto`, `UpdateProductDto`, `AdjustStockDto: { quantityDelta: int!=0, reason: string(5..500) }`, `ImportProductsCsvDto`.

## 12. Response DTOs
- `ProductDetailDto` (`costPriceMinor` omitted unless user holds `PERM-062`), `InventoryMovementDto`, `CsvImportResultDto`.

## 13. Validation Rules
- `sku` trimmed, `1..100` chars, unique within `tenant_id`.
- `sellingPriceMinor >= 0` integer; CSV parser converts decimal BDT `"1250.50"` -> `125050` using string math (`Math.round` avoided on floats).
- `AdjustStockDto.quantityDelta !== 0`.

## 14. Business Rules
- Tenant A and Tenant B can both own SKU `"TSHIRT-BLK-M"`, enforced cleanly via `(tenant_id, sku)` uniqueness.
- Outbound order line items always snapshot `product_name`, `variant_name`, `sku`, and `unit_price_minor`.
- Full WMS (bins, batches, purchase orders, FIFO/LIFO valuation) explicitly out of v1 scope (`01-PRD` §3).

## 15. State Transitions
- `is_active`: `true` <-> `false`; soft-deleted (`deleted_at IS NOT NULL`) variants cannot be added to new orders but remain visible in past `order_items`.

## 16. Error & Edge Cases
- Negative stock resulting from manual adjust or race condition -> `422 VALIDATION_ERROR` (`INSUFFICIENT_STOCK`).
- Malformed CSV encoding (UTF-8 BOM Bangla names) -> strip BOM cleanly and validate UTF-8.

## 17. Loading, Empty, Success & Failure UI States
- Product grid/table skeleton; "Add your first product or import CSV" CTA; prominent error-CSV download button on failed imports.

## 18. Notifications & Events
- `catalog.low_stock` when `balance_after <= low_stock_threshold` (deduped once per crossing threshold).

## 19. Background Jobs
- Asynchronous processing if CSV exceeds 1,000 rows (`report-generation` style worker or inline `< 1,000` rows).

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-061`–`065`; `costPriceMinor` stripped at serializer level when `PERM-062` absent; product images uploaded via R2 presigned URL with magic-byte check.

## 21. Audit Logging Requirements
- Audited: `catalog.product_created`, `catalog.product_updated`, `catalog.stock_adjusted`, `catalog.csv_imported`.

## 22. Unit Tests
- `TEST-043` (Unit): Decimal string BDT-to-poysha converter (`"149.99"` -> `14999`, rejects invalid currencies).
- `TEST-044` (Unit): CSV row validator produces structured error rows without mutating valid rows on dry-run/atomic failure.

## 23. Integration Tests
- `TEST-045` (Integration): Tenant A and Tenant B create identical SKU `"SKU-001"` independently; duplicate `"SKU-001"` inside Tenant A fails `409`.
- `TEST-046` (Integration): `GET /products` omits `costPriceMinor` for `OPERATIONS_EXECUTIVE` (`403`/omitted) and includes it for `CLIENT_OWNER`.

## 24. E2E Tests
- `TEST-047` (Frontend): CSV import error file download + low-stock badge rendering.
- `TEST-048` (E2E): Create product -> create order (stock reserves) -> adjust stock -> cancel order (stock releases) -> verify movement ledger.

## 25. Acceptance Criteria
- SKU unique per tenant; price changes never alter historical orders; stock adjustments require reason & permission; import errors downloadable without corruption.

## 26. Dependencies on Other Modules
- `MOD-004` (Order stock reserve/release), `MOD-007` (Return restock), `MOD-018` (R2 images & RLS).

## 27. External Integration Dependencies
- Cloudflare R2 for product images & error CSVs.

## 28. Definition of Done
- `DB-061`–`065` migrated with RLS, `CatalogService` & CSV importer verified, `UI-033`/`034`/`065` complete, `TEST-043`–`048` passing.
