# Operix BD

**Multi-tenant managed e-commerce operations and omnichannel customer support platform for Bangladeshi online sellers.**

---

## Current Status

- **Stage:** Documentation & Architecture Blueprint Complete (`v2.0.0`) — **Application implementation starts at `PHASE-01`**.
- **Master Documentation Hub:** Open [docs/README.md](file:///C:/Sofof_tech_2026/operix-bd/docs/README.md) for the complete architecture, 20 module specifications (`docs/modules/`), database design (`DATABASE-DESIGN.md`), API catalogue (`API-CATALOGUE.md`), UI specifications (`SCREEN-SPECIFICATIONS.md`), and 24 sequential phase execution blueprints (`docs/phases/`).

## Stack Baseline (Evaluated 2026 LTS)

- **Frontend (`apps/web`, `apps/widget`):** Next.js 16 (App Router, React 19), TypeScript Strict, Tailwind CSS v4, shadcn/ui, Redux Toolkit + RTK Query, React Hook Form + Zod, `next-intl` (`bn` / `en`).
- **Backend (`apps/api`, `apps/worker`):** NestJS 12 (ESM), TypeScript Strict, Drizzle ORM + PostgreSQL 18 (`FORCE ROW LEVEL SECURITY`), Redis / Valkey + BullMQ v6, Socket.IO (`@socket.io/redis-adapter`), `nestjs-zod` + OpenAPI 3.1.
- **Infrastructure (Singapore `asia-southeast1`/`sin1`):** Vercel Pro (`apps/web`), Render/Railway (`apps/api`, `apps/worker`, Managed PG 18 PITR, Managed Redis), Cloudflare R2 (`$0` egress private object storage).

## Quick Start for Implementation Sessions

1. Read [docs/README.md](file:///C:/Sofof_tech_2026/operix-bd/docs/README.md) and [docs/PHASE-EXECUTION-GUIDE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/PHASE-EXECUTION-GUIDE.md).
2. Confirm `PHASE-00` decisions in [docs/phases/PHASE-00-AUDIT-AND-DECISIONS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-00-AUDIT-AND-DECISIONS.md).
3. Begin implementation strictly at [docs/phases/PHASE-01-PROJECT-FOUNDATION.md](file:///C:/Sofof_tech_2026/operix-bd/docs/phases/PHASE-01-PROJECT-FOUNDATION.md).
