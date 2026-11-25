# Frontend Architecture & Design System (`apps/web`, `packages/ui`, `apps/widget`)

**Framework:** Next.js 16.x (App Router) + React 19 + TypeScript Strict  
**Styling & UI:** Tailwind CSS v4 (`@theme`) + shadcn/ui (`data-slot`, no `forwardRef`)  
**State & Forms:** RTK Query + Redux Toolkit v2 (ephemeral UI state only) + React Hook Form + Zod (`@operix/contracts`)  
**Localization:** `next-intl` (`bn` default/selectable + `en`, `Asia/Dhaka`, `BDT` formatting)

---

## 1. Application Structure & Route Groups (`apps/web/src/`)

```text
apps/web/src/
  app/
    layout.tsx                        # Root HTML, fonts (Inter + Noto Sans Bengali), next-intl provider, Redux store provider, Toaster
    globals.css                       # Tailwind v4 `@import "tailwindcss"` + `@theme` CSS tokens
    (public)/
      page.tsx                        # Landing / redirect to /login or active surface
    (auth)/
      login/page.tsx                  # UI-001
      forgot-password/page.tsx        # UI-002
      reset-password/page.tsx         # UI-003
      mfa/verify/page.tsx             # UI-004
      invite/accept/page.tsx          # UI-005
    (staff)/app/
      layout.tsx                      # StaffWorkspaceShell (Tenant Switcher + Staff Sidebar + Topbar + Realtime Socket Provider)
      dashboard/page.tsx              # UI-006
      crm/...                         # MOD-001 & MOD-014 routes
      clients/...                     # MOD-002 routes
      subscriptions/...               # MOD-002 & MOD-013 routes
      inbox/...                       # MOD-003 3-panel Inbox routes
      operations/...                  # MOD-004, 005, 006, 007, 008 + Customers routes
      workforce/...                   # MOD-009 routes
      quality/...                     # MOD-010 routes
      reports/...                     # MOD-012 routes
      finance/...                     # MOD-013 routes
      marketing/...                   # MOD-014 routes
      automation/...                  # MOD-016 routes
      knowledge/...                   # MOD-017 routes
      support/...                     # MOD-019 routes
      notifications/page.tsx          # MOD-015
      settings/...                    # Profile, Security/MFA, Roles, Templates, Audit Logs
    (portal)/portal/
      layout.tsx                      # ClientPortalShell (Single-tenant context locked to seller tenant)
      dashboard/page.tsx              # UI-060..UI-076
      ...
    (platform)/platform/
      layout.tsx                      # PlatformAdminShell (Global system governance)
      overview/page.tsx               # UI-077..UI-086
      ...
  features/                           # Domain-colocated feature slices (inbox/, orders/, verification/, courier/, ...)
    <feature>/
      api/<feature>.api.ts            # RTK Query `apiSlice.injectEndpoints(...)`
      components/                     # Feature-specific UI components
      hooks/                          # Feature hooks (socket listeners, URL filter sync)
  store/
    index.ts                          # `makeStore()` per-request SSR-safe Redux Toolkit store
    api-slice.ts                      # Base RTK Query `fetchBaseQuery` with `X-Tenant-Id`, `X-CSRF-Token`, and `/auth/refresh` mutex
    ui-slice.ts                       # Strictly UI state: activeTenantId, sidebarCollapsed, activeInboxTab
  lib/
    money.ts                          # `formatBdtMinor(7000)` -> `"৳ 70.00"` / `"৳ ৭০.০০"`
    datetime.ts                       # `Asia/Dhaka` Intl formatter
    socket.ts                         # Typed Socket.IO client + reconnect sync hook
```

---

## 2. Design System Specification (`packages/ui` + `globals.css`)

**Aesthetic Mandate:** Clean, flat, high-density operational SaaS design prioritizing rapid scanning, readability in Bangla and English, and zero decorative clutter, heavy shadows, or thick high-contrast borders.

### Color Tokens (`OKLCH` / CSS Variables via Tailwind v4 `@theme`)
- **Surfaces:** `--background: #F8FAFC`, `--card: #FFFFFF`, `--muted: #F1F5F9`, `--popover: #FFFFFF`.
- **Ink / Text:** `--foreground: #0F172A`, `--muted-foreground: #475569`.
- **Brand Primary (Operix Teal-Slate):** `--primary: #0F766E`, `--primary-foreground: #FFFFFF`.
- **Borders & Dividers:** Subtle hairline borders only: `border-border/60` (`#E2E8F0`). Avoid `border-2` except active focus rings (`ring-2 ring-primary/30`).
- **Elevation / Shadows:** Flat surfaces (`shadow-none`) for tables/cards; `shadow-xs` maximum for dropdowns/popovers; `shadow-sm` only for floating dialogs/drawers. Never use `shadow-md` or `shadow-lg` on operational cards.
- **Semantic Status Badges (Accessible WCAG AA contrast):**
  - `SUCCESS` (`ACTIVE`, `DELIVERED`, `CONFIRMED`, `PAID`): `bg-emerald-50 text-emerald-700 border-emerald-200/70`
  - `WARNING` (`PENDING_VERIFICATION`, `GRACE`, `CALLBACK_SCHEDULED`, `LOW_STOCK`): `bg-amber-50 text-amber-800 border-amber-200/70`
  - `DANGER` (`FAILED`, `CANCELLED`, `BREACHED`, `SUSPENDED`, `RTO`): `bg-rose-50 text-rose-700 border-rose-200/70`
  - `UNKNOWN` (`UNKNOWN`, `PENDING_RECONCILIATION`): `bg-purple-50 text-purple-800 border-purple-200/70` (visually distinct so operators never confuse `UNKNOWN` with `SUCCESS` or `FAILED`!)
  - `INFO` (`QUEUED`, `SENDING`, `IN_TRANSIT`, `OPEN`): `bg-sky-50 text-sky-700 border-sky-200/70`

### Typography, Spacing & Breakpoints
- **Fonts:** `Inter` (`--font-sans` Latin/numbers with `tabular-nums` on all prices, quotas, KPIs) + `Noto Sans Bengali` (`--font-bengali` crisp Bangla script rendering) + `JetBrains Mono` (IDs, tracking numbers, webhooks).
- **Scale:** Compact operational density: Page title `text-xl font-semibold`, Section heading `text-sm font-semibold`, Body `text-sm` (14px), Table cells `text-xs`/`text-sm` with `py-2 px-3`.
- **Border Radius:** `--radius: 0.5rem` (`rounded-lg` cards/dialogs, `rounded-md` inputs/buttons, `rounded-full` status pills).
- **Breakpoints:** Tailwind defaults (`sm: 640px`, `md: 768px`, `lg: 1024px`, `xl: 1280px`, `2xl: 1536px`). Staff Inbox 3-panel layout activates at `lg:` (`>= 1024px`) and switches to tabbed view on mobile/tablet; Client Portal is fully responsive down to `360px`.

### Standard Shared Primitives (`packages/ui`)
- `<Button variants="default|secondary|outline|ghost|destructive" size="sm|default|icon" />`
- `<DataTable />` (server-side pagination, column sort, URL filter sync, skeleton loading, empty state, bulk action bar with confirmation dialog)
- `<StatusBadge />` (maps canonical backend enums to localized label + semantic colors)
- `<ConfirmDialog />` (required for destructive/irreversible operations, optional mandatory `reason` textarea)
- `<SlideOverDrawer />` (quick order creation from inbox, lead detail, shipment reconciliation)
- `<PermissionGate perm="PERM-xxx" fallback={...} />` (UX convenience only; backed by server 403 handling)
- `<StateBoundary />` (standardized `LoadingSkeleton`, `EmptyState`, `ErrorBanner` with Retry + `requestId`, `ForbiddenView`)

---

## 3. Frontend Engineering Standards

1. **RSC vs Client Components:** Layouts and top-level route pages act as Server Components reading auth/locale cookies and avoiding client bundle bloat for static metadata; interactive data grids, 3-panel inbox, forms, and realtime subscribers live in explicit `"use client"` feature components.
2. **Cache Invalidation & Optimistic Updates:** RTK Query mutations invalidate targeted entity + list tags (`providesTags` / `invalidatesTags`). Use optimistic UI **strictly** for low-risk UI toggles (marking notification read, adding conversation tag) and **never** for financial, order creation, courier booking, or provider message confirmation (messages stay `QUEUED` until WebSocket `inbox.message.status_changed` updates them).
3. **Form Handling:** React Hook Form + `zodResolver` importing schemas directly from `@operix/contracts`. Submit buttons show spinner + disable double-submit; idempotency keys are generated per form submission attempt via `crypto.randomUUID()` and preserved across network retries.
4. **URL State:** Search query, status tabs, date ranges, `page`, `limit`, and `sortBy` live in URL `searchParams` (not Redux), keeping filters bookmarkable.
5. **Accessibility:** All icon-only buttons carry `aria-label`; modals trap focus (`Radix Dialog`); tables use proper `<th>` headers; keyboard shortcuts in Inbox (`r` reply, `n` internal note, `e` resolve) trigger only when focus is outside inputs and are documented in a `?` shortcut dialog.
6. **Error Boundaries:** Wrap each surface layout (`(staff)`, `(portal)`, `(platform)`) in React Error Boundaries reporting sanitized exceptions to Sentry and rendering a recoverable reload UI.
