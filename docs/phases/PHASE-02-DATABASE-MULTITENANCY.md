# PHASE-02 — Database Foundation & Multi-Tenant Architecture

### A. Phase Overview
- **Objective:** Implement the Drizzle ORM + PostgreSQL 18 database foundation, core multi-tenant schema (`tenants`, `tenant_settings`, `tenant_business_hours`, `tenant_holidays`), PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`), `TenantDbService`, `IdempotencyService`, `OutboxService`, and append-only `AuditService`.
- **Business Value:** Establishes unbreakable database-enforced tenant isolation and transactional reliability before any feature table is built.
- **Scope:** Core foundation tables (`DB-007`, `DB-009`–`DB-011`, `DB-017`–`DB-020`), Drizzle migrations `0001`–`0002`, `operix_app` non-superuser DB role, `TenantDbService` transaction wrapper, outbox worker relay (`outbox-relay`).
- **Dependencies:** `PHASE-01`.
- **Expected Deliverables:** Clean SQL migrations, RLS policies active on tenant tables, idempotency interceptor, outbox relay running in `apps/worker`, green cross-tenant & immutability DB integration tests.
- **Estimated Complexity:** High (Core security & reliability foundation).
- **External Blockers:** None.

### B. Exact Implementation Scope
- **Must Be Implemented:** PostgreSQL enums (`0001`), core tenant & infra schema (`DB-007`, `DB-009`–`DB-011`, `DB-017`–`DB-020`), `TenantDbService.withTenant(tenantId, fn)` and `withPlatformScope(fn)`, `IdempotencyInterceptor`, `OutboxService` + `outbox-relay` BullMQ consumer, `AuditService` with PII redaction, `/health/ready` checking live DB + Redis connectivity, DB seed runner.
- **Must NOT Be Implemented:** User login/JWT/RBAC UI (`PHASE-03`), CRM/Clients (`PHASE-04`), Inbox/Orders (`PHASE-05`+).
- **Reuses:** `CoreConfigModule`, `packages/contracts`, Docker PG 18 & Redis from `PHASE-01`.
- **Later Phases Depending on This Phase:** Every domain phase (`PHASE-03`–`PHASE-23`).

### C. Backend Tasks
1. Configure `drizzle.config.ts` and `DatabaseModule` connecting two pools or roles cleanly (`operix_migrator` for CI migrations vs least-privilege `operix_app` for runtime so `FORCE ROW LEVEL SECURITY` and `REVOKE UPDATE/DELETE` always enforce!).
2. Build `TenantDbService`:
   - `withTenant(tenantId: string, fn: (tx) => Promise<T>)`: opens PostgreSQL transaction, executes `SELECT set_config('app.current_tenant_id', $1, true)`, executes `fn(tx)`.
   - `withPlatformScope(fn)`: sets `app.platform_scope = 'true'` locally for dual-scope/platform queries.
   - `withSystemBypass(fn)`: restricted strictly to auth login/webhook lookup before tenant resolution.
3. Implement `AuditService`: sanitizes sensitive fields (`password`, `token`, `secret`, `encrypted_*`) and inserts immutable rows into `audit_logs` (`DB-019`) using the caller's active `tx`.
4. Implement `OutboxService` (`DB-018`): writes `outbox_events` inside domain `tx`, notifies `outbox-relay` BullMQ job post-commit (with 1s polling fallback so Redis blips recover automatically).
5. Implement `IdempotencyInterceptor` (`DB-017`): checks `(tenant_id, route_key, idempotency_key)` + request SHA-256 hash; replays stored response on identical retry or throws `409 IDEMPOTENCY_CONFLICT` on mismatched body.
6. Implement `AesGcmService` & `BlindIndexService` (`core/crypto/`) using versioned encryption key + separate HMAC pepper.
7. Upgrade `GET /api/v1/health/ready` to ping PostgreSQL (`SELECT 1`) and Redis (`PING`) returning `503` on failure.

### D. Frontend Tasks
- No new user-facing pages in this phase (API/infra foundation); update `apps/web` health indicator dev helper if applicable.

### E. Database Tasks
1. **Migration `0001_extensions_and_enums.sql`:** Enable `pgcrypto`, create all 23 canonical PostgreSQL enums (`DATABASE-DESIGN.md` §2).
2. **Migration `0002_core_tenants_infra.sql`:** Create `DB-007` (`tenants`), `DB-009` (`tenant_settings`), `DB-010` (`tenant_business_hours`), `DB-011` (`tenant_holidays`), `DB-017` (`idempotency_keys`), `DB-018` (`outbox_events`), `DB-019` (`audit_logs`), `DB-020` (`security_events`).
3. Apply RLS policies (`tenant_isolation_*`) on `tenant_settings`, `tenant_business_hours`, `tenant_holidays`, and dual-scope RLS on `audit_logs`.
4. Execute `REVOKE UPDATE, DELETE ON audit_logs, security_events FROM operix_app;`.
5. Create idempotent seed script inserting synthetic Tenant A & Tenant B **only when `NODE_ENV !== 'production'`**.

### F. Integration Tasks
- **Ready to Implement:** Local PostgreSQL 18 + Redis + Drizzle migrations.

### G. Testing Tasks
- **Unit (`TEST-103`, `TEST-104`):** `AesGcmService` encryption/decryption + key versioning; `AuditService` redacts secrets/passwords recursively.
- **Integration (`TEST-105`, `TEST-121`):**
  - Attempt raw `UPDATE` / `DELETE` on `audit_logs` via `operix_app` -> expect PostgreSQL permission error!
  - Execute `TenantDbService.withTenant(tenantA)` querying `tenant_settings` seeded for `tenantB` -> expect 0 rows returned (RLS active)!
  - Verify `IdempotencyInterceptor` replays exact cached response on duplicate key and throws `409 IDEMPOTENCY_CONFLICT` on altered payload.
  - Verify `OutboxService` recovers `PENDING` row via polling when Redis connection briefly drops (`TEST-125`).

### H. File-Level Implementation Guidance
```text
apps/api/src/core/
  database/{database.module.ts, tenant-db.service.ts, drizzle.config.ts, migrations/0001_*.sql, migrations/0002_*.sql, seeds/dev-tenants.seed.ts}
  crypto/{aes-gcm.service.ts, blind-index.service.ts}
  idempotency/{idempotency.interceptor.ts, idempotency.service.ts}
  outbox/{outbox.service.ts, outbox.relay.ts}
  audit/{audit.service.ts}
```

### I. Acceptance Criteria
1. Clean DB migration applies from empty database without errors.
2. `FORCE ROW LEVEL SECURITY` confirmed active under `operix_app` role via automated negative test.
3. Append-only `audit_logs` rejects updates/deletes at DB engine level.
4. `IdempotencyInterceptor` & `OutboxService` integration tests pass.

### J. Definition of Done
- [ ] Migrations `0001`–`0002` clean up/down verified.
- [ ] `TenantDbService`, `AuditService`, `OutboxService`, `IdempotencyInterceptor`, `AesGcmService` implemented & strict-typed.
- [ ] Security tests (`RLS` isolation + `audit_logs` immutability) green.
- [ ] `/health/ready` checks PG + Redis accurately.
- [ ] Documentation synced with actual migration filenames.

### K. Handoff to `PHASE-03`
- **Available:** `TenantDbService`, `AuditService`, `OutboxService`, `IdempotencyInterceptor`, `AesGcmService`, `tenants` root table.
- **Must Remain Stable:** `SET LOCAL app.current_tenant_id` session variable name and `operix_app` non-superuser role model.
- **Next Prerequisites:** `PHASE-02` migrations running cleanly in test DB.
