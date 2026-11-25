# 08 — System Architecture

**Status:** Approved Baseline Blueprint (2026 LTS Verified)  
**Architecture Style:** Modular Monolith + Independent BullMQ Worker Processes  
**Related Docs:** [BACKEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/BACKEND-ARCHITECTURE.md), [FRONTEND-ARCHITECTURE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/FRONTEND-ARCHITECTURE.md), [DATABASE-DESIGN.md](file:///C:/Sofof_tech_2026/operix-bd/docs/DATABASE-DESIGN.md), [15-DECISIONS-AND-OPEN-QUESTIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/15-DECISIONS-AND-OPEN-QUESTIONS.md)

---

## 1. Architectural Pattern Decision

Operix BD uses a **modular monolith (`apps/api`) paired with dedicated background worker/scheduler processes (`apps/worker`)**, sharing strict Zod contracts (`packages/contracts`) and UI primitives (`packages/ui`) inside a pnpm/Turborepo workspace (`ADR-004`).

### Why Modular Monolith First
- All 20 modules participate in tightly coupled ACID transactions (e.g., creating an order reserves/adjusts stock, snapshots line items, logs order history, writes an audit event, and queues a COD verification outbox event in a single PostgreSQL commit).
- Eliminates distributed transaction complexity (2PC/Saga choreography), inter-service auth overhead, and multi-service deployment drift for an initial engineering team.
- Module boundaries are enforced statically (ESLint `no-restricted-imports` + NestJS module exports + domain service interfaces) so high-throughput domains like `inbox` or `webhooks` can later be extracted into standalone services if measured scale demands it.

---

## 2. Evaluated 2026 Technology Stack

Every stack choice below has been evaluated against 2026 maintenance status, LTS lifecycle, framework compatibility, Bangladesh hosting cost/latency, and operational simplicity.

| Layer | Recommended Choice (2026) | Version Target | Alternatives Evaluated | Justification & Trade-offs |
|---|---|---|---|---|
| **Runtime** | Node.js LTS | `22.12+` / `24 LTS` | Node 20, Bun, Deno | Required by NestJS 12 ESM and TypeORM 1.0+/Drizzle; mature Redis/PostgreSQL native drivers and hosting support. |
| **Package Manager / Monorepo** | `pnpm` + Turborepo | `pnpm 9+`, `turbo 2+` | npm workspaces, Nx | Strict phantom-dependency prevention (`pnpm`), fast cached task graph (`turbo`), zero-config CI support. |
| **Frontend Framework** | Next.js (App Router) + React | Next.js `16.x`, React `19.x` | Next.js 14 (EOL), Remix/React Router v7, Vite SPA | Next.js 14 reached EOL in late 2025 and Next.js 15 is Maintenance LTS; Next.js 16 provides active LTS, Turbopack, and clean RSC/Client boundaries across `/app`, `/portal`, `/platform`. |
| **Styling & UI** | Tailwind CSS v4 + shadcn/ui | Tailwind `4.x`, shadcn latest | MUI, Ant Design, Chakra UI | CSS-first `@theme` config, React 19 native `ref` support (`data-slot`), zero runtime CSS-in-JS penalty, full ownership of accessible Radix-based primitives. |
| **Client & Server State** | RTK Query + Redux Toolkit + React Hook Form + Zod | RTK `2.x`, RHF `7.x`, Zod `3.x/4.x` | TanStack Query + Zustand | Matches team preference; RTK v2 per-store runtime prevents SSR state leakage across concurrent requests; single Zod schemas shared from `packages/contracts`. |
| **i18n Localization** | `next-intl` | `4.x` | `react-i18next`, custom JSON | Native Next.js App Router RSC + Client Component support for Bangla (`bn`) and English (`en`) plus `Asia/Dhaka` date/BDT currency formatting. |
| **Backend Framework** | NestJS | `12.x` (ESM-first) | Express raw, Fastify raw, AdonisJS | Structured DI, guards/interceptors/pipes, native Standard Schema compatibility (`nestjs-zod`), first-class OpenAPI generation, and WebSocket gateway support. |
| **Database** | PostgreSQL | `18.x` | MySQL 8, MongoDB | Strict ACID, `TIMESTAMPTZ`, `JSONB`, partial unique indexes, full-text search (`tsvector`), and Row-Level Security (RLS) defense-in-depth (`ADR-005`). |
| **ORM / Query Layer** | **Drizzle ORM** (`drizzle-orm` + `drizzle-kit` + `pg`) | `drizzle-orm` latest (`0.4x+`) | TypeORM `1.x`, Prisma | **Replaces unverified TypeORM preference (`ADR-011`)**: eliminates duplicate `class-validator` vs Zod validation, gives native PostgreSQL `pgPolicy` RLS + `SET LOCAL` transaction ergonomics, ESM-native, zero hydration bloat. |
| **Cache & Queue Broker** | Redis / Valkey + BullMQ | Redis `7.4+` / Valkey `8+`, BullMQ `6.x` | RabbitMQ, SQS, pg-boss | Sub-millisecond rate limiting, Socket.IO pub/sub, and BullMQ v6 retries/backoff/delayed jobs/DLQ (`ADR-006`). |
| **Realtime Transport** | NestJS Socket.IO Gateway + `@socket.io/redis-adapter` | Socket.IO `4.x` | Raw `ws`, SSE, Pusher | Bi-directional typing/presence + automatic fallback + multi-instance horizontal scaling via Redis pub/sub (`ADR-013`). |
| **API Documentation** | `@nestjs/swagger` + `nestjs-zod` | OpenAPI `3.1` | Hand-written YAML | Auto-generates OpenAPI spec directly from shared `packages/contracts` Zod schemas (`ADR-011`). |
| **Object Storage** | **Cloudflare R2** (S3-compatible) | S3 v3 SDK | AWS S3, MinIO (local) | **$0 egress fee** vs AWS S3 `$0.09/GB`, ~$0.015/GB-month storage, edge PoP proximity to Bangladesh (`ADR-015`). Local dev uses MinIO. |
| **Testing** | Vitest + Playwright + k6 | Vitest `3+`, Playwright `1.5x` | Jest + Cypress | Single fast ESM runner (`Vitest`) for API, Worker, Web, and Contracts; Playwright for E2E cross-tenant/browser suites (`ADR-018`). |
| **Observability** | Pino (`nestjs-pino`) + Sentry + OpenTelemetry | Pino `9+`, Sentry SDK | Winston, console logs | Structured JSON logs with correlation IDs and automatic PII/secret redaction paths; low CPU overhead. |
| **Hosting & Region** | Vercel (`apps/web`) + Render or Railway (**Singapore `asia-southeast1`/`sin1`**) | Managed PaaS | AWS ECS/EKS, self-managed VPS | 45–75 ms RTT from Dhaka vs 160–220 ms US/EU; avoids Kubernetes operational overhead during early scale (`ADR-015`). |

---

## 3. High-Level System Topology

```mermaid
flowchart TB
  STAFF["Staff Browser (/app)"] --> EDGE["Vercel Edge / Cloudflare WAF"]
  PORTAL["Client Browser (/portal)"] --> EDGE
  ADMIN["Platform Admin (/platform)"] --> EDGE
  VISITOR["Seller Website Visitor (Widget)"] --> EDGE
  META_EXT["Meta / WhatsApp / Courier / Payment Providers"] --> EDGE

  EDGE --> NEXT["apps/web (Next.js 16 App Router)"]
  EDGE --> API["apps/api (NestJS 12 REST + Webhooks + Socket.IO)"]

  NEXT -->|"HTTPS REST + Cookie/Bearer"| API
  STAFF -.->|"WSS Socket.IO"| API
  VISITOR -.->|"Widget WSS / HTTPS"| API

  API -->|"RLS Transaction (SET LOCAL tenant_id)"| PG[("PostgreSQL 18 (Primary + PITR)")]
  API -->|"Cache / Rate Limit / Socket.IO Adapter"| REDIS[("Redis / Valkey")]
  API -->|"Presigned Put/Get"| R2[("Cloudflare R2 (Private Bucket)")]

  API -->|"Outbox / Enqueue"| REDIS
  REDIS --> WORKER["apps/worker (BullMQ Consumers + Cron Scheduler)"]
  WORKER --> PG
  WORKER --> R2
  WORKER -->|"Adapter Layer (Circuit Breaker + Retry)"| ADAPTERS["Meta Graph v26 / WhatsApp / Couriers / SSLCommerz / Email-SMS / AI"]
```

---

## 4. Monorepo Workspace Layout

```text
operix-bd/
  apps/
    web/                     # Next.js 16 App Router (/app, /portal, /platform, auth routes)
    api/                     # NestJS 12 modular monolith (HTTP REST, Webhooks, Socket.IO Gateway)
    worker/                  # Standalone BullMQ worker + scheduler process reusing API domain modules
    widget/                  # Lightweight embeddable Website Live Chat bundle (IIFE/ESM < 35 KB gzipped)
  packages/
    contracts/               # Shared Zod schemas, enums, error codes, DTO types, OpenAPI metadata
    ui/                      # Shared shadcn/ui + Tailwind v4 design-system components & tokens
    config/                  # Typed env parsing schemas & shared constants (timezone, currency, limits)
    eslint-config/           # Monorepo lint & module-boundary restriction rules
    typescript-config/       # Shared strict tsconfig bases (ESM NodeNext / Next.js)
  infrastructure/
    docker/                  # Local docker-compose.yml (PostgreSQL 18, Redis, MinIO, Mailpit)
    deployment/              # Render / Railway / Vercel IaC specs & health scripts
    monitoring/              # Sentry, alert rules, OpenTelemetry / Prometheus configs
  docs/                      # Master documentation pack, modules/, phases/
  .github/
    workflows/               # CI (lint, typecheck, unit, integration, contract, E2E) & CD
```

---

## 5. Hosting & Cost Profile (Initial Production Footprint — Singapore)

| Component | Recommended Provider | Region | Estimated Monthly Cost (USD) | Notes |
|---|---|---|---|---|
| Frontend (`apps/web` + `widget` CDN) | Vercel Pro | Global Edge / `sin1` | ~$20/mo | Required Pro tier for commercial production usage. |
| API + Worker (`apps/api`, `apps/worker`) | Render Pro or Railway Pro | Singapore (`sin1` / `asia-southeast1`) | ~$20–$40/mo | Always-on containers (2 instances min in prod: 1 API + 1 Worker). |
| PostgreSQL 18 (Managed + Daily Backup/PITR) | Render Managed PG or Neon/Supabase/Railway | Singapore (`sin1` / `ap-southeast-1`) | ~$15–$25/mo | Single region co-located with API/Worker (<2 ms DB RTT). |
| Redis / Valkey (Managed) | Render Key-Value / Upstash / Railway | Singapore | ~$10/mo | Persistent AOF/RDB config recommended for BullMQ queue durability. |
| Object Storage | Cloudflare R2 | Automatic / APAC | ~$1–$5/mo | $0 egress fees; 10 GB free tier then ~$0.015/GB. |
| Error Tracking & Logs | Sentry Developer/Team + Better Stack | Cloud | $0–$29/mo | Generous starter tiers; strict PII scrubbing enabled. |
| **Total Baseline** | | | **~$66–$129/mo** | Scales vertically & horizontally without architecture rewrite. |

---

## 6. Cross-Cutting Architectural Invariants

1. **Tenant Context Resolution:** Every tenant-scoped request resolves `tenantId` strictly from the authenticated user's verified session/membership or verified webhook connection (`channel_connections.external_account_id`), never from unvalidated request payloads.
2. **Defense-in-Depth Isolation:** Application guards + explicit service/repository `tenantId` filters + PostgreSQL RLS (`SELECT set_config('app.current_tenant_id', $1, true)` inside transaction).
3. **Money & Time Representation:** Money is stored as `BIGINT` integer minor units (`BDT poysha`, where `100 poysha = 1.00 BDT`) with explicit `currency = 'BDT'`; timestamps are stored as `TIMESTAMPTZ` UTC and formatted in `tenants.timezone` (`Asia/Dhaka` default).
4. **Provider Normalization & `UNKNOWN` Safety:** Every external provider lives behind an adapter (`integrations/*`); timeouts or ambiguous HTTP responses record `UNKNOWN` / `PENDING_RECONCILIATION` and schedule verification rather than pretending success or blindly retrying non-idempotent bookings.
5. **Outbox Guarantee:** Domain mutations that enqueue external dispatches or realtime broadcasts write to `outbox_events` in the same PostgreSQL transaction before BullMQ enqueueing so Redis hiccups never lose committed business intent.
