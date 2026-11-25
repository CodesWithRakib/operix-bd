# 14 — Production Runbook

**Deployment & Env Config:** [ENVIRONMENT-AND-DEPLOYMENT.md](file:///C:/Sofof_tech_2026/operix-bd/docs/ENVIRONMENT-AND-DEPLOYMENT.md)  
**Target Region:** Singapore (`asia-southeast1` / `sin1`) — Vercel Pro (`apps/web`, `widget`) + Render/Railway (`apps/api`, `apps/worker`, PG 18 PITR, Redis) + Cloudflare R2

---

## 1. Environments & Data Hygiene

- **Local (`docker-compose.yml`):** Synthetic dev data, MinIO S3, Mailpit SMTP, local mocks (`NODE_ENV=development`).
- **Staging:** Production-like Singapore containers with Meta Development Mode / SSLCommerz Sandbox / Courier test accounts and synthetic tenants (`A`, `B`).
- **Production:** Real seller data, verified secrets in hosting Secret Manager, `operix_app` non-superuser DB connection enforcing PostgreSQL RLS.
- **Strict Rule:** Never dump or copy production customer PII into local or staging environments.

---

## 2. Controlled Deployment Sequence

1. Verify CI green on release tag (`lint`, `typecheck`, `unit`, `integration`, `E2E`, `verify-rls.sql`).
2. Confirm recent pre-deploy PostgreSQL snapshot exists.
3. Run backward-compatible SQL migrations (`DATABASE_MIGRATOR_URL`, expand-and-contract only).
4. Deploy `apps/api`; wait for `/api/v1/health/ready` (`200 OK`, verifying PG + Redis + R2).
5. Deploy `apps/worker` (graceful `SIGTERM` drains up to 25s before replacing worker instances).
6. Deploy `apps/web` & `apps/widget` CDN on Vercel Pro.
7. Run smoke suite (`TEST-139`) and monitor Sentry, Pino logs, and `/platform/overview` for 30 minutes.

---

## 3. Health Checks & Telemetry

- **API Probes:** `/api/v1/health/live` (process alive), `/api/v1/health/ready` (`503` if PostgreSQL, Redis, or shutdown fails; **never** fails on third-party Meta/Courier outages!).
- **Composite Platform Health (`/platform/overview` / `API-144`):** Displays PG pool latency, Redis memory/eviction (`noeviction`), R2 bucket reachability, active `apps/worker` heartbeats, BullMQ queue depth & oldest job age, `job_failures` DLQ count, `webhook_events` failure rate, and expiring `channel_connections` tokens.

---

## 4. Incident Severity & Response Playbook

| Severity | Definition | Target Ack | Immediate Containment |
|---|---|---|---|
| **P0 (Critical)** | Suspected cross-tenant exposure, secret/token leak, unauthorized refund/financial mutation, DB corruption | `< 15 min` | Isolate affected tenant/flag, revoke compromised credentials/sessions (`DELETE /auth/sessions`), preserve `audit_logs` & `security_events` evidence, notify Platform Owner & legal counsel per PDPA 2026 duty. |
| **P1 (Major)** | Platform outage (`/health/ready` failing), primary webhook ingestion halted, worker crash loop | `< 30 min` | Check DB/Redis connectivity & recent deploy; pause affected BullMQ queue if looping; rollback app image or apply forward fix. |
| **P2 (Degraded)** | Single external provider down (e.g., Pathao API 5xx), growing DLQ backlog, async export delay | `< 2 hours` | Circuit breaker opens automatically; notify operations staff via `/platform` banner to use Manual Courier/MFS fallback SOP; inspect `/platform/jobs`. |
| **P3 (Minor)** | Isolated UI defect, translation typo, single non-blocking retry | Next business day | Log defect ticket with correlation `requestId` and fix in normal PR workflow. |

---

## 5. Queue & `UNKNOWN` Shipment/Payment Recovery

1. Open `/platform/jobs` (`UI-083`) or `/platform/webhooks` (`UI-082`) to inspect sanitized failure payload and stack summary.
2. **Pause affected queue** if a bug or provider error risks duplicate bookings or charges.
3. For `courier-booking` or `subscription-billing` failures: run **reconciliation** (`API-098` or `API-129` Validation API) to verify provider ground truth BEFORE triggering retry.
4. Deploy code fix / restore provider health -> execute reasoned retry (`API-146` / `API-145`) which preserves `idempotency_key` and audits operator identity.

---

## 6. Backup Verification & Restore Drill Procedure

1. Provision isolated temporary staging PostgreSQL 18 instance (`operix_restore_verify`).
2. Restore latest production snapshot / PITR timestamp (`RPO <= 15m` target).
3. Run `verify-rls.sql`, verify row counts across `tenants`, `orders`, `invoices`, `audit_logs`, and run read-only API login + tenant isolation check.
4. Record measured `rpo_minutes`, `rto_minutes`, and verifier user via `POST /admin/backups/drills` (`API-148`) into `backup_records` (`DB-124`), then destroy temporary instance.

---

## 7. Credential Rotation & Rollback Principles

- **Zero-Downtime Key Rotation (`PII_ENCRYPTION_KEY`, `CREDENTIALS_MASTER_KEY`, Provider Secrets):** Support `key_version` tag (`V1` -> `V2`) so `AesGcmService` decrypts with matching `key_version` and re-encrypts lazily/via batch job before retiring `V1`. For Meta/Courier tokens, generate new token, update `channel_credentials`, verify test ping, then revoke old credential.
- **Rollback Rule:** Never execute automatic `DOWN` migrations against production databases with live customer data. Roll back application containers (`apps/api`, `apps/worker`, `apps/web`) safely while keeping schemas backward-compatible (`expand-and-contract`), or restore from PITR snapshot if severe corruption occurred.
