# PHASE-22 — Production Deployment & Launch

### A. Phase Overview
- **Objective:** Provision Singapore (`asia-southeast1`/`sin1`) production infrastructure (Vercel Pro frontend, Render/Railway API + Worker + Managed PostgreSQL 18 with PITR + Managed Redis + Cloudflare R2), configure secrets, DNS/TLS/WAF, monitoring/alerts (Sentry + Pino + metrics), verify a live **backup restore drill** into an isolated database, activate approved external integrations, run smoke checks, and execute soft launch.
- **Business Value:** Transitions Operix BD safely from verified staging into live production operations with proven disaster recovery and zero false readiness claims.
- **Scope:** Production IaC/env provisioning, CI/CD release pipeline, observability & alerting, restore drill evidence (`backup_records`), Gates C, D, and E sign-off, soft launch with Pilot Client #1.
- **Dependencies:** `PHASE-21`.
- **Expected Deliverables:** Live `app.operixbd.com`, `portal.operixbd.com`, `api.operixbd.com`, `widget.operixbd.com`; active Sentry/uptime alerts; signed restore drill evidence; completed `RELEASE-CHECKLIST.md` Gates A–E.
- **Estimated Complexity:** High (Operational precision & zero-downtime release).
- **External Blockers:** Any external integration lacking live approval/credentials (`Meta App Review`, `BTRC SMS`, `SSLCommerz KYC`, `Paperfly WINGS`) MUST remain explicitly toggled off / in documented manual fallback mode until approved (`INTEGRATION-TRACKER.md`).

### B. Exact Implementation Scope
- **Must Be Implemented:** Managed PG 18 (PITR + encrypted automated daily backups), `operix_app` least-privilege DB credentials, Managed Redis (AOF/RDB persistence), Cloudflare R2 private bucket with CORS & lifecycle rules, Secret Manager population, GitHub Actions CD pipeline (`migrate -> deploy api -> deploy worker -> deploy web`), Sentry + uptime/queue/error alerts, live backup restoration drill into isolated staging DB logged in `backup_records`, production smoke tests, and pilot onboarding activation.
- **Must NOT Be Implemented:** Copying real production customer PII down into local/dev environments; enabling unapproved BTRC SMS or unverified Meta Live endpoints; launching without tested restore drill.
- **Reuses:** `ENVIRONMENT-AND-DEPLOYMENT.md`, `14-PRODUCTION-RUNBOOK.md`, `RELEASE-CHECKLIST.md`, `13-OPERATIONS-SOP.md`.
- **Later Phases Depending on This Phase:** `PHASE-23` (Post-launch monitoring & stabilization).

### C. Backend Tasks
1. Provision `apps/api` and `apps/worker` services in Singapore (`sin1` / `asia-southeast1`), binding production secrets strictly via provider Secret Manager.
2. Execute ordered migrations `0001`..`0020` and reference-only seeds (`roles`, `permissions`, `courier_providers`, `notification_templates`, `feature_flags` — **NEVER seed synthetic dev tenants in production!**).
3. Verify `/health/live`, `/health/ready`, BullMQ worker heartbeats, and Socket.IO Redis adapter across live instances.
4. Execute controlled smoke tests (create internal test ticket/draft, verify R2 signed upload/download, verify Sentry test event captures correlation ID without PII).

### D. Frontend Tasks
1. Deploy `apps/web` to Vercel Pro with custom domains (`app.operixbd.com`, `portal.operixbd.com`) and CDN host for `apps/widget` (`widget.operixbd.com/widget.js`).
2. Verify `NEXT_PUBLIC_*` environment config, SSL/TLS HSTS headers, and zero console/network errors via live Playwright smoke check.

### E. Database Tasks
1. Configure automated daily PG 18 snapshots + continuous WAL PITR (`RPO <= 15 min` target).
2. **Mandatory Pre-Launch Restore Drill (`14-PRODUCTION-RUNBOOK.md` §7):** Restore snapshot into isolated verification DB, verify table row counts, RLS active status, and login read check, and record RPO/RTO timings in `/platform/backups` (`DB-124`).

### F. Integration Tasks
- **Activate Live Only If Approved:**
  - Verify Meta App Live mode + Webhook subscription (`X-Hub-Signature-256`) if App Review approved; otherwise keep Website Chat live and mark Meta `PENDING_APPROVAL`.
  - Configure Pilot Client #1 courier credentials (Steadfast/Pathao/RedX) OR confirm Manual Courier SOP ready.
  - Configure SSLCommerz Live (or Manual MFS verification SOP if KYC still pending).
  - Keep `sms_enabled = false` until BTRC Masking Sender ID registration completes.

### G. Testing Tasks
- **Production Smoke Suite:** Auth login + privileged TOTP MFA, `/health/ready = 200`, R2 presigned upload, WebSocket connection, Website Widget load, and backup restore drill verification (`TEST-138`–`140`).

### H. File-Level Implementation Guidance
```text
infrastructure/
  deployment/{render.yaml OR railway.toml, vercel.json}
  monitoring/{sentry-alerts.md, uptime-checks.yml}
.github/workflows/deploy-production.yml
```

### I. Acceptance Criteria
1. All 5 Release Gates (`A` Engineering, `B` Security, `C` Operations, `D` Integration/Fallback, `E` Business/Legal) in `RELEASE-CHECKLIST.md` formally signed off.
2. Tested backup restore drill recorded in `backup_records` with measured RPO/RTO.
3. Unapproved external integrations safely disabled behind feature flags with active manual fallbacks.

### J. Definition of Done
- [ ] Production services deployed in Singapore (`asia-southeast1` / `sin1`).
- [ ] Migrations + reference seeds applied cleanly (no dev synthetic data in prod).
- [ ] Sentry, structured logs, queue/DLQ alerts, and uptime checks active.
- [ ] Restore drill executed and documented.
- [ ] `RELEASE-CHECKLIST.md` Gates A–E signed off.
- [ ] Pilot Client #1 onboarded via `13-OPERATIONS-SOP.md`.

### K. Handoff to `PHASE-23`
- **Available:** Live Operix BD production platform serving pilot client(s).
- **Must Remain Stable:** Production release tag, backup schedules, on-call incident rota.
- **Next Prerequisites:** Continuous post-launch telemetry monitoring, billing cycle audit, and pilot metric calibration (`PHASE-23`).
