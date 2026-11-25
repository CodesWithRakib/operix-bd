# Coding Conventions

**Scope:** Consistent naming, file layout, typing, SQL/ORM, API, UI, and test conventions across all `operix-bd` packages.

---

## 1. File & Symbol Naming

| Artifact | Convention | Example |
|---|---|---|
| Files & Directories | `kebab-case` | `order-pricing.service.ts`, `verification-queue.tsx` |
| Classes, Interfaces, Types, React Components | `PascalCase` | `OrderPricingService`, `InboxThreadPanel`, `CreateOrderDto` |
| Functions, Methods, Variables, Hooks | `camelCase` | `calculateOrderTotalsMinor`, `useTenantPermissions` |
| Constants & Enum Keys | `UPPER_SNAKE_CASE` | `ORDER_STATUS.PENDING_VERIFICATION`, `MAX_UPLOAD_BYTES` |
| NestJS Suffixes | `.module.ts`, `.controller.ts`, `.service.ts`, `.repository.ts`, `.guard.ts`, `.interceptor.ts`, `.processor.ts`, `.gateway.ts`, `.spec.ts` | `orders.controller.ts`, `orders.service.spec.ts` |
| Next.js App Router Files | `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx` | `app/(staff)/app/operations/orders/page.tsx` |
| Drizzle Schema Files | `<domain>.schema.ts` | `orders.schema.ts` |
| Database Tables & Columns | `snake_case`, plural table names | `order_items`, `unit_price_minor`, `created_at` |
| PostgreSQL Indexes & Constraints | `idx_<table>_<cols>`, `uq_<table>_<cols>`, `fk_<table>_<ref>`, `chk_<table>_<rule>` | `uq_orders_tenant_order_number`, `chk_orders_total_non_negative` |

---

## 2. TypeScript & Zod Contract Patterns

1. **Contracts First (`packages/contracts`):**
   - Define enums as `export const OrderStatusSchema = z.enum([...]); export type OrderStatus = z.infer<typeof OrderStatusSchema>;`.
   - Export request/response schemas and inferred TypeScript types together so API controllers and RTK Query endpoints share exact types.
2. **No Default Exports in Shared/Backend Code:** Use named exports everywhere in `apps/api`, `apps/worker`, and `packages/*` (Next.js App Router route files `page.tsx`/`layout.tsx` remain default exports per framework requirement).
3. **Money & Date Types:**
   - Suffix every minor-unit integer field with `Minor` in JSON/TS (`subtotalMinor`, `deliveryFeeMinor`, `totalMinor`) and `_minor` in PostgreSQL (`subtotal_minor`).
   - Dates in JSON are ISO 8601 UTC strings (`2026-11-25T10:30:00.000Z`).
4. **Bangladesh Phone Normalization:**
   - Store canonical E.164 `+8801XXXXXXXXX` (14 chars, operator prefixes `013`–`019`) inside encrypted storage and compute HMAC-SHA256 on normalized `+8801XXXXXXXXX`. Accept local inputs `01XXXXXXXXX`, `8801XXXXXXXXX`, `+8801XXXXXXXXX` and normalize server-side via `@operix/contracts/phone`.

---

## 3. Backend (NestJS + Drizzle) Conventions

- **Tenant Scoping:** All tenant-scoped repository methods take `dbOrTx` (from `TenantDbService.withTenant(tenantId, ...)`), never an unconfigured global pool, and still include `eq(table.tenantId, tenantId)` explicitly alongside PostgreSQL RLS.
- **Explicit Column Selection:** Never `SELECT *` on tables containing encrypted PII or sensitive hashes unless the use case explicitly requires decryption; project explicit columns in Drizzle `.select({ ... })`.
- **Error Throwing:** Throw typed domain exceptions (`new DomainException('INVALID_STATE_TRANSITION', ...)`), never raw `throw new Error('bad')` or `HttpException` inside domain services.
- **Swagger Decorators:** Every controller route uses `@ApiOperation({ summary, operationId: 'API-xxx' })`, `@ApiOkResponse`, and `@ApiBearerAuth()` / cookie security annotations.

---

## 4. Frontend (Next.js 16 + RTK Query + shadcn/ui) Conventions

- **Server vs Client Components:**
  - Keep `page.tsx` and layout shells as **Server Components** where feasible (reading session/locale cookies and checking initial auth redirect), delegating interactive tables/forms/inbox panes to `"use client"` feature components under `src/features/<module>/components/`.
- **RTK Query Organization:**
  - One base `apiSlice` (`fetchBaseQuery` with automatic `/auth/refresh` mutex retry on `401`).
  - Feature modules inject endpoints via `apiSlice.injectEndpoints(...)` and define granular cache tags (`Order`, `Conversation`, `Product`, `Ticket`).
- **Forms:** Always use `useForm({ resolver: zodResolver(Schema) })` paired with shadcn `<Form>`, `<FormField>`, `<FormMessage>`. Disable submit button while `isSubmitting`, show inline field errors + top alert for server errors.
- **URL-Driven Filters:** Sync table search, status filter, page, and sort to URL `searchParams` so links are shareable and Back navigation preserves state.
- **UI Styling Rules:** Clean flat surfaces (`bg-card`, `border-border/60`, subtle `shadow-xs`), compact operational spacing, zero heavy gradients or decorative fluff, semantic status badge tokens defined once in `packages/ui`.
- **i18n:** Never hardcode visible user-facing English or Bangla strings inside TSX components; use `useTranslations('<namespace>')` (`messages/en.json` and `messages/bn.json`).

---

## 5. Testing Conventions

- Co-locate unit tests next to source (`order-pricing.service.spec.ts`); place API/DB integration tests under `apps/api/test/integration/` and Playwright tests under `apps/web/e2e/`.
- Name test files and `describe`/`it` blocks with stable IDs where mapped: `it('[TEST-034] rejects invalid order status transition from DELIVERED to DRAFT', ...)`.
- Every integration test suite runs against an isolated PostgreSQL test database/schema with real migrations and RLS enabled (never mock SQL away in integration tests).
