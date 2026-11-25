# PHASE-01 — Project Foundation & Development Environment

### A. Phase Overview
- **Objective:** Bootstrap the Turborepo/pnpm monorepo with working local Next.js 16, NestJS 12, BullMQ Worker skeleton, shared `@operix/contracts` & `@operix/ui`, Docker services (PostgreSQL 18, Redis, MinIO, Mailpit), CI pipeline, and Swagger/OpenAPI setup.
- **Business Value:** Gives the engineering team a repeatable, type-safe, linted local environment and CI safety net on day 1.
- **Scope:** Workspace scaffolding, shared packages, local Docker Compose, design-system base tokens, Pino logging, health probes, CI workflow.
- **Dependencies:** `PHASE-00`.
- **Expected Deliverables:** Running `pnpm dev` starting `web` (`:5000` or `:3000`), `api` (`:4000`), `worker`, and Docker infra (`PG:5432`, `Redis:6379`, `MinIO:9000`, `Mailpit:8025`); green GitHub Actions CI.
- **Estimated Complexity:** Medium.
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** Workspace tooling (`pnpm-workspace.yaml`, `turbo.json`), `packages/typescript-config`, `packages/eslint-config` (with module-boundary rules), `packages/config` (Zod env validation), `packages/contracts` (envelopes, error codes, BD phone & money schemas), `packages/ui` (Tailwind v4 `@theme` + initial shadcn/ui primitives), `apps/api` bootstrap (Helmet, CORS, Pino, Swagger, `/health/live`), `apps/worker` bootstrap, `apps/web` Next.js 16 shell + `next-intl` (`bn`/`en`), `.github/workflows/ci.yml`, `infrastructure/docker/docker-compose.yml`.
- **Must NOT Be Implemented:** Business tables, user login, CRM, Inbox, Orders, or external provider API calls.
- **Reuses:** Standards from `08-SYSTEM-ARCHITECTURE.md`, `ENGINEERING-STANDARDS.md`, `CODING-CONVENTIONS.md`, `FRONTEND-ARCHITECTURE.md`.
- **Later Phases Depending on This Phase:** All implementation phases (`PHASE-02`–`PHASE-23`).

### C. Backend Tasks
1. Initialize `apps/api` (`NestJS 12` ESM, `Node 22+`) with `main.ts` configuring `rawBody: true` on webhook paths, `cookieParser`, `Helmet`, strict `CORS`, graceful shutdown (`enableShutdownHooks()`), and `@nestjs/swagger` + `nestjs-zod` OpenAPI endpoint at `/api/docs`.
2. Implement `CoreConfigModule` importing `@operix/config` Zod environment schema failing fast on missing vars.
3. Configure `nestjs-pino` structured JSON logger with `CorrelationMiddleware` (`X-Request-Id`) and PII/secret `redact` array (`authorization`, `cookie`, `password`, `token`, `secret`).
4. Implement `ResponseEnvelopeInterceptor`, `GlobalExceptionFilter`, and `ZodValidationPipe` matching `API-STANDARDS.md`.
5. Implement `GET /api/v1/health/live` (and stub `/health/ready` ready for `PHASE-02` DB/Redis checks).
6. Scaffold `apps/worker` standalone NestJS application context connecting to BullMQ Redis config.

### D. Frontend Tasks
1. Initialize `apps/web` (`Next.js 16` App Router, React 19, TypeScript strict, Tailwind CSS v4).
2. Configure `packages/ui` with Tailwind v4 `@theme` design tokens (`#0F766E` primary, `#F8FAFC` background, `Inter` + `Noto Sans Bengali`), and add initial shadcn/ui primitives (`Button`, `Input`, `Card`, `Badge`, `Dialog`, `Toast/Sonner`, `Skeleton`).
3. Configure `next-intl` with `messages/en.json` and `messages/bn.json` plus locale switcher (`bn` / `en`) and `formatBdtMinor()` / `formatDhakaDate()` utilities.
4. Set up Redux Toolkit `makeStore()` (`apps/web/src/store/`) + base RTK Query `apiSlice` pointing to `NEXT_PUBLIC_API_URL`.
5. Create clean landing placeholder route + shared `StateBoundary` (`Loading`, `Empty`, `Error` with `requestId`) components.

### E. Database Tasks
1. Create `infrastructure/docker/docker-compose.yml` running PostgreSQL 18 (`5432`, database `operix_bd_dev`), Redis 7.4 (`6379`), MinIO (`9000`/`9001` S3 local), and Mailpit (`1025`/`8025`).
2. Add initial `pg` + `drizzle-orm` connection test in `/health/ready` prep.

### F. Integration Tasks
- **Ready to Implement:** Local Docker PostgreSQL, Redis, MinIO, Mailpit, Sentry SDK optional init (no-op when `SENTRY_DSN` unset).
- **Requires Credentials / Deferred:** Production Render/Railway/Vercel/Cloudflare R2 tokens (used later in `PHASE-22`).

### G. Testing Tasks
- **Unit (`TEST-121` baseline):** `@operix/contracts` phone normalization (`017...`, `+88017...`, rejects `011...`) and money minor-unit helper (`"70.00"` -> `7000`).
- **Integration:** Boot `apps/api` in Vitest and verify `GET /api/v1/health/live` returns standard envelope + `X-Request-Id` header, and invalid payload triggers `VALIDATION_ERROR` envelope.
- **Frontend:** Vitest renders `StatusBadge` and locale switcher without React 19 hydration warnings.
- **CI Pipeline:** GitHub Actions runs `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.

### H. File-Level Implementation Guidance
```text
operix-bd/
  package.json, pnpm-workspace.yaml, turbo.json, .env.example
  packages/
    typescript-config/base.json, nestjs.json, nextjs.json
    eslint-config/index.js
    config/src/env.schema.ts
    contracts/src/{index.ts, envelopes.ts, errors.ts, phone.ts, money.ts}
    ui/src/components/{button.tsx, badge.tsx, card.tsx, data-table.tsx, state-boundary.tsx}
  apps/
    api/src/{main.ts, app.module.ts, common/*, core/observability/*, modules/health/*}
    worker/src/{main.ts, worker.module.ts}
    web/src/{app/layout.tsx, app/globals.css, store/*, lib/{money.ts, datetime.ts}, messages/{en.json, bn.json}}
  infrastructure/docker/docker-compose.yml
  .github/workflows/ci.yml
```

### I. Acceptance Criteria
1. Fresh developer clones repo, runs `docker compose up -d && pnpm install && pnpm dev`, and reaches `/api/docs` and Next.js web app within 5 minutes.
2. `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` all pass with zero `any` errors.
3. No `.env` or secret committed to Git.

### J. Definition of Done
- [ ] Monorepo builds cleanly (`web`, `api`, `worker`, `packages/*`).
- [ ] All `@operix/contracts` base schemas tested.
- [ ] Health endpoint + Pino correlation logging verified.
- [ ] i18n `bn`/`en` + `BDT` minor-unit formatting verified.
- [ ] CI workflow runs and passes on PR.
- [ ] `ENVIRONMENT-AND-DEPLOYMENT.md` local setup steps verified verbatim.

### K. Handoff to `PHASE-02`
- **Available:** Monorepo, validated config, shared Zod contracts, UI kit, Docker PG/Redis/MinIO, CI.
- **Must Remain Stable:** Envelope structure, `packages/contracts` import aliases, ESLint boundary rules.
- **Next Prerequisites:** PostgreSQL 18 + Redis running in Docker for schema migrations & RLS tests.
