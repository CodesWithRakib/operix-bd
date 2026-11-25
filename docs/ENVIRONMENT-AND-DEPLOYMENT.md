# Environment & Deployment Blueprint

**Target Production Region:** Singapore (`asia-southeast1` / `sin1`) — 45–75 ms RTT from Dhaka (`ADR-015`)  
**Environments:** `local` -> `staging` -> `production` (never copy production customer PII into `local` or `staging`)

---

## 1. Local Development Setup (`PHASE-01`)

1. **Prerequisites:** Node.js `>=22.12 LTS`, `pnpm >=9.0`, Docker & Docker Compose.
2. **Start Infrastructure:** `docker compose -f infrastructure/docker/docker-compose.yml up -d`
   - PostgreSQL 18 on `localhost:5432` (`operix_bd_dev`)
   - Redis 7.4 on `localhost:6379`
   - MinIO (S3-compatible R2 emulator) on `localhost:9000` (Console `:9001`)
   - Mailpit (SMTP capture) on `localhost:1025` (Web UI `:8025`)
3. **Bootstrap & Migrate:** `pnpm install && pnpm --filter api db:migrate && pnpm --filter api db:seed:dev`
4. **Run All Apps:** `pnpm dev` (`apps/web` `:5000`, `apps/api` `:4000`, `apps/worker`, `apps/widget`).

---

## 2. Environment Variable Contract (Zero Secrets Committed)

Validated at startup via `packages/config/src/env.schema.ts`.

### `apps/api` & `apps/worker`
- `NODE_ENV` (`development|test|staging|production`), `PORT` (`4000`), `APP_URL`, `PORTAL_URL`, `API_PUBLIC_URL`
- `DATABASE_URL` (runtime `operix_app` non-superuser role URL enforcing RLS)
- `DATABASE_MIGRATOR_URL` (CI-only elevated role for migrations)
- `REDIS_URL` (`redis://...`)
- `JWT_ACCESS_SECRET` / `JWT_PRIVATE_KEY` & `JWT_PUBLIC_KEY` (RS256/EdDSA or 256-bit secret)
- `PII_ENCRYPTION_KEY_V1` (32-byte base64 key for `AesGcmService`)
- `BLIND_INDEX_PEPPER` (32-byte hex HMAC key for `phone_search_hash`)
- `CREDENTIALS_MASTER_KEY_V1` (32-byte base64 key for `channel_credentials` & `courier_accounts`)
- `S3_ENDPOINT`, `S3_REGION` (`auto` for R2), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`
- `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`
- `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_SANDBOX`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`
- `AI_PROVIDER` (`gemini|openai`), `AI_API_KEY`
- `SENTRY_DSN`

### `apps/web`
- `NEXT_PUBLIC_API_URL` (`https://api.operixbd.com/api/v1`)
- `NEXT_PUBLIC_WS_URL` (`wss://api.operixbd.com`)
- `NEXT_PUBLIC_WIDGET_CDN_URL` (`https://widget.operixbd.com/widget.js`)

---

## 3. Production Hosting Topology (Singapore)

| Service | Provider | Configuration |
|---|---|---|
| `apps/web` + `widget.js` | Vercel Pro | `app.operixbd.com`, `portal.operixbd.com`, `widget.operixbd.com`; Edge CDN caching static chunks |
| `apps/api` | Render Pro / Railway Pro (`sin1` / `asia-southeast1`) | Always-on (`>=1`–`2` instances behind TLS load balancer), `/health/ready` check, 30s graceful shutdown |
| `apps/worker` | Render Background Worker / Railway (`sin1`) | Separate process running BullMQ consumers + cron schedulers (`concurrency` tuned per queue) |
| PostgreSQL 18 | Managed PG in Singapore | Daily automated snapshots + continuous WAL Point-in-Time Recovery (PITR), encrypted at rest |
| Redis / Valkey | Managed Redis in Singapore | Persistent AOF/RDB enabled (`maxmemory-policy noeviction` for BullMQ safety!) |
| Object Storage | Cloudflare R2 | Private bucket (`operix-bd-prod-private`), public access blocked, CORS allowlisted strictly to `app`/`portal` origins |

---

## 4. CI/CD Pipeline (`.github/workflows/`)

1. **Pull Request (`ci.yml`):**
   - `pnpm install --frozen-lockfile`
   - `pnpm lint && pnpm typecheck`
   - `pnpm --filter @operix/contracts test`
   - Spin up Postgres 18 + Redis + MinIO service containers -> run `db:migrate` -> `verify-rls.sql` -> `pnpm test` (Vitest unit + integration + contract)
   - `pnpm build` across `web`, `api`, `worker`, `widget`
   - Playwright E2E smoke + `axe-core` + `check-i18n.ts`
2. **Production Release (`deploy-production.yml`):**
   - Build immutable release tag -> run **backward-compatible** DB migrations (`DATABASE_MIGRATOR_URL`) -> deploy `apps/api` -> wait `/health/ready = 200` -> deploy `apps/worker` -> deploy `apps/web` -> execute production smoke suite.

---

## 5. Backup, Restore Drill & Rollback Protocol

- **Targets (Subject to Owner Confirmation):** `RPO <= 15 minutes` (PITR), `RTO <= 2 hours`.
- **Restore Drill Schedule:** Executed prior to launch (`PHASE-22`) and monthly/quarterly thereafter into an isolated staging DB (`14-PRODUCTION-RUNBOOK.md` §7), verified for row counts, RLS enforcement, and logged in `backup_records` (`DB-124`).
- **Rollback Strategy:** Never auto-rollback destructive SQL migrations. Use expand-and-contract forward migrations, revert application container version (`apps/api`, `apps/worker`, `apps/web`) while reconciling in-flight BullMQ jobs cleanly.
