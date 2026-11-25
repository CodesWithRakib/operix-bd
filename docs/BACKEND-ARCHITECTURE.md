# Backend Implementation Architecture Blueprint (`apps/api` & `apps/worker`)

**Framework:** NestJS 12.x (ESM, Node.js 22+ LTS)  
**ORM / Database:** Drizzle ORM + PostgreSQL 18 (with Row-Level Security)  
**Validation / OpenAPI:** `packages/contracts` Zod schemas + `nestjs-zod` (Standard Schema) + `@nestjs/swagger`  
**Queues / Realtime:** BullMQ v6 (Redis/Valkey) + Socket.IO Gateway (`@socket.io/redis-adapter`)

---

## 1. Monorepo App Boundaries (`apps/api` vs `apps/worker`)

Both `apps/api` and `apps/worker` import shared domain modules cleanly without duplicating business rules:
- **`apps/api`**: HTTP REST controllers, Webhook ingestion endpoints, Socket.IO WebSocket Gateway, Auth/RBAC/Tenant HTTP guards, Swagger/OpenAPI spec generation (`/api/docs`), `/health` probes. Does **not** execute heavy long-running loops synchronously.
- **`apps/worker`**: Independent NestJS application context (`NestFactory.createApplicationContext(WorkerModule)`) running BullMQ `@Processor` workers and `@Cron` / BullMQ repeatable schedulers. Shares domain services and Drizzle schema/repositories with `apps/api`.

---

## 2. NestJS Project Structure (`apps/api/src/`)

```text
apps/api/src/
  main.ts                          # Bootstrap, Helmet, CORS, rawBody capture, cookie-parser, Swagger, graceful shutdown
  app.module.ts                    # Root module wiring CoreModule + Domain Modules + HealthModule
  core/
    config/                        # Validated @operix/config environment module
    database/
      database.module.ts           # pg Pool + Drizzle instance
      tenant-db.service.ts         # Transaction wrapper setting `SET LOCAL app.current_tenant_id`
      schema/                      # Re-exports or imports canonical Drizzle pgTable schemas
      migrations/                  # Generated SQL migrations (drizzle-kit) + RLS SQL scripts
      seeds/                       # Deterministic idempotent dev/test/plan/RBAC seeds
    redis/                         # Shared Redis client + distributed lock helper (Redlock/SET NX PX)
    outbox/                        # Transactional outbox writer + polling/trigger publisher
    idempotency/                   # IdempotencyInterceptor + idempotency_keys repository
    audit/                         # Append-only AuditService + @Audited() interceptor
    storage/                       # Cloudflare R2 / S3 presigned URL + magic-byte inspection service
    observability/                 # Pino logger config (PII redaction), CorrelationIdMiddleware, Sentry filter
  common/
    decorators/                    # @CurrentUser(), @TenantContext(), @RequirePermissions(), @AllowPlatformOnly(), @Public()
    guards/                        # JwtAuthGuard, TenantMembershipGuard, PermissionGuard, EntitlementGuard, ThrottlerGuard
    interceptors/                  # ResponseEnvelopeInterceptor, CorrelationInterceptor, IdempotencyInterceptor, AuditInterceptor
    filters/                       # GlobalExceptionFilter (maps Drizzle/Zod/Domain errors to standard error envelope)
    pipes/                         # ZodValidationPipe (nestjs-zod)
    errors/                        # DomainError subclasses mapped to canonical error codes
  modules/                         # Strictly bounded feature modules (27 cohesive modules covering MOD-001..MOD-020)
    auth/                          # Login, refresh rotation, MFA TOTP, password reset, sessions
    access-control/                # Roles, permissions, scope evaluator, role assignments
    tenants/                       # Tenant core, settings, business hours, holidays, RLS management
    crm/                           # MOD-001: Leads, activities, proposals, contracts, lead->tenant conversion
    clients/                       # MOD-002: Client profiles, onboarding checklists, service agreements
    subscriptions/                 # MOD-002: Plans, features, subscriptions, usage metering, entitlement checks
    marketing/                     # MOD-014: Campaigns, campaign_leads, referrals, testimonial consents
    customers/                     # MOD-003/004: Encrypted customer profiles, blind-index search, identities, merge
    channels/                      # MOD-003: Channel connections, encrypted credential refs, OAuth/Embedded Signup
    webhooks/                      # Signature verification, webhook_events inbox, deduplication, replay
    inbox/                         # MOD-003: Conversations, messages, assignments, tags, internal notes, saved replies
    widget-gateway/                # MOD-003: Website Live Chat public handshake, visitor JWT, origin verification
    catalog/                       # MOD-008: Categories, products, variants, images, inventory movements, CSV import
    orders/                        # MOD-004: Orders, snapshots, BDT poysha pricing engine, status state machine
    verification/                  # MOD-005: COD verification queue, call attempts, callback schedules, advisory risk
    courier/                       # MOD-006: Courier accounts, pickup stores, shipments, events, settlements, reconciliation
    returns/                       # MOD-007: Return requests, items, evidence, approvals, refunds, exchange orders
    workforce/                     # MOD-009: Teams, employees, staff-client assignments, shifts, attendance, leave
    tasks/                         # MOD-009: Operational tasks, comments, handover reassignment
    quality/                       # MOD-010: Versioned QA templates/checklists, reviews, SLA policies & clock engine
    reports/                       # MOD-012: Centralized KPI query services, async CSV/XLSX/PDF export jobs
    finance/                       # MOD-013: Invoices (immutable), payments, adjustments, expenses, payroll, P&L
    notifications/                 # MOD-015: Templates, preferences, quiet hours, delivery logs
    automation/                    # MOD-016: Versioned workflows, trigger->condition->action runner, AI suggestion service
    knowledge/                     # MOD-017: Categories, versioned articles, search, employee acknowledgments
    security/                      # MOD-018: Consent records, data export/deletion workflows, API keys, security events
    support/                       # MOD-019: Client support tickets, scoped messages vs internal notes, CSAT
    platform/                      # MOD-020: Global configs, feature flags, job/DLQ console, webhook inspector, health
  integrations/                    # External adapters behind strict domain interfaces
    messaging/                     # MessagingProvider interface -> meta-messenger, instagram, whatsapp-cloud, widget
    couriers/                      # CourierProvider interface -> steadfast, pathao, redx, paperfly, manual
    payments/                      # PaymentGateway interface -> sslcommerz, bkash, nagad, manual
    comms/                         # EmailProvider (SES/Resend/Postmark) + SmsProvider (BTRC A2P adapter)
    ai/                            # AiProvider interface (OpenAI/Gemini/Anthropic abstraction with PII redactor)
  realtime/
    realtime.module.ts             # Socket.IO Gateway + @socket.io/redis-adapter + room authorization
```

---

## 3. Module Dependency & Boundary Rules

Enforced via ESLint `eslint-plugin-boundaries` / `no-restricted-imports`:
1. **Unidirectional Layering:** `Controller -> Service -> Repository / TenantDbService`. Controllers NEVER inject Drizzle directly or contain business state-transition rules.
2. **No Cross-Module Private Repository Access:** Module A must NEVER import Module B's Drizzle table or repository directly for mutations; Module A calls Module B's exported public Service (e.g., `OrdersService` calls `CatalogService.adjustStock()` inside a shared `tx` transaction handle) or emits a domain/outbox event.
3. **Adapters Isolated from Domain:** `integrations/*` implement interfaces defined by `channels/`, `courier/`, `finance/`, `notifications/`, `automation/`. Provider DTOs MUST be normalized at adapter boundary before returning to services.
4. **No Circular Module Imports:** Avoid `forwardRef()`; break cycles with domain event emitters or shared foundation services (`OutboxService`, `AuditService`, `TenantDbService`).

---

## 4. Request Lifecycle & Guard Execution Order

Every HTTP request executes in this strict deterministic NestJS pipeline:

1. **`CorrelationMiddleware`:** Reads or generates `X-Request-Id` (`uuid`), binds AsyncLocalStorage request context (correlation ID, IP, user agent) for Pino logs.
2. **Raw Body Preservation (Webhook routes only):** Captures unparsed `Buffer` as `req.rawBody` before JSON parsing for HMAC-SHA256 verification (`X-Hub-Signature-256`).
3. **`JwtAuthGuard` (Global `APP_GUARD`):** Skipped only on `@Public()` routes (`/auth/login`, `/auth/refresh`, `/webhooks/*`, `/widget/*`, `/health/*`). Validates short-lived access JWT from `Authorization: Bearer` or HttpOnly `operix_access` cookie, checks `user_sessions.revoked_at IS NULL` in Redis session revocation cache + DB fallback.
4. **`CsrfGuard`:** Enforces custom CSRF header/double-submit token on cookie-authenticated state-changing (`POST`/`PUT`/`PATCH`/`DELETE`) browser requests; exempts Bearer-only API requests and external webhooks.
5. **`TenantMembershipGuard`:** Resolves active `tenantId` from `X-Tenant-Id` header or route param `:tenantId`, verifies active membership (`tenant_members` for client users OR `staff_client_assignments` for Operix employees; `@AllowPlatformOnly()` routes bypass tenant selection only for verified platform roles). Never reads `tenantId` from request body for auth.
6. **`PermissionGuard`:** Evaluates `@RequirePermissions('PERM-xxx')` against user's resolved role permissions + scope (`GLOBAL`, `TENANT`, `TEAM`, `ASSIGNED`, `OWN`).
7. **`EntitlementGuard`:** Evaluates `@RequireEntitlement('feature_key' | 'quota_key')` against tenant's active/trial/grace subscription (`MOD-002`).
8. **`ZodValidationPipe`:** Validates `body`, `query`, and `params` using `packages/contracts` Zod schemas; strips unknown fields (`.strict()` or whitelist) and maps Zod issues to `VALIDATION_ERROR`.
9. **`IdempotencyInterceptor`:** On mutating routes marked `@Idempotent()`, reads `Idempotency-Key` header, hashes request payload (`SHA-256`), acquires short Redis lock, returns cached response if identical key+hash already succeeded, or returns `409 IDEMPOTENCY_CONFLICT` if key reused with different payload.
10. **Service Layer + `TenantDbService`:** Executes business rules inside `db.transaction(async (tx) => { await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`); ... })`.
11. **`AuditInterceptor` + `OutboxService`:** Records before/after redacted snapshot in `audit_logs` and inserts async job intents into `outbox_events` inside the SAME database transaction.
12. **`ResponseEnvelopeInterceptor` & `GlobalExceptionFilter`:** Wraps responses in `{ success, data, meta }` or normalizes errors to `{ success: false, error: { code, message, details, requestId } }`.

---

## 5. Authentication, Refresh Token Rotation & MFA Design

- **Password Hashing:** `argon2` (`argon2id`, memory 64 MiB, time cost 3, parallelism 1). Minimum password length 12 chars; checked against common breached passwords list where configured.
- **Token Lifecycle:**
  - **Access Token:** Short-lived JWT (15 minutes), signed with asymmetric EdDSA/RS256 or rotated HS256 secret, includes `sub` (userId), `sid` (sessionId), `ver` (tokenVersion). Stored in HttpOnly, Secure, `SameSite=Lax` cookie (`operix_access`) for web clients, or Bearer token for widget/API.
  - **Refresh Token:** Opaque cryptographically random 64-byte token, SHA-256 hashed in `refresh_tokens` linked to `session_id` and `family_id`. TTL 14 days (7 days for privileged roles). Stored in HttpOnly, Secure, `SameSite=Strict` cookie (`operix_refresh`) scoped to `/api/v1/auth/refresh`.
  - **Refresh Rotation & Reuse Detection:** Every `/auth/refresh` call atomically revokes the used refresh token (`replaced_by_token_id`) and issues a new one in the same `family_id`. If an already-used/revoked token is replayed, **the entire token family and `user_session` are immediately revoked** and a `security_events` alert (`REFRESH_TOKEN_REUSE_DETECTED`) is emitted.
- **MFA Strategy:** Mandatory TOTP (`RFC 6238`, 30s window, encrypted TOTP secret + 8 single-use hashed backup recovery codes) for `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER`, and optional/configurable for all other users (`tenant_settings.require_mfa`). Login yields a temporary `mfa_challenge_token` (5-min TTL) until `/auth/mfa/verify` completes.
- **Session Revocation:** Terminating or suspending an employee (`MOD-009`), disabling a tenant member, or changing password sets `user_sessions.revoked_at = NOW()` AND writes `revoked_sid:{sessionId}` to Redis (TTL 15 min) so active access tokens fail immediately without waiting for expiry.

---

## 6. WebSocket Gateway Architecture (`apps/api/src/realtime`)

- **Transport & Scaling:** Socket.IO namespace `/realtime` (and `/widget` for website chat visitors) backed by `@socket.io/redis-adapter` using separate Redis pub/sub clients so multiple `apps/api` instances broadcast seamlessly.
- **Handshake Auth:** Browser connects with HttpOnly cookie (or short-lived WS ticket issued by `POST /api/v1/auth/ws-ticket` if cross-subdomain); Gateway verifies JWT + session revocation cache on `handleConnection`. Unauthenticated sockets are disconnected immediately.
- **Room Naming & Authorization:**
  - `tenant:{tenantId}:inbox` — joined only after verifying user belongs to `tenantId` (client member or assigned staff) and holds `inbox.conversations.read`.
  - `tenant:{tenantId}:conversation:{conversationId}` — joined on viewing a thread after verifying conversation assignment/scope (`ASSIGNED` scope users cannot join unassigned/other agents' restricted rooms unless supervisor).
  - `tenant:{tenantId}:orders` — joined with `orders.read`.
  - `user:{userId}:notifications` — personal notifications and task alerts.
- **Event Payload Standard:** Every emitted event carries `{ eventId: uuid, eventName, tenantId, timestamp, data }` so clients deduplicate duplicate deliveries during reconnects.
- **Reconnection & Catch-up:** On `reconnect`, frontend calls REST incremental sync (`GET /conversations?updatedAfter=...` and `GET /conversations/:id/messages?afterMessageId=...`) to close any gap missed while offline.

---

## 7. BullMQ Queues, Reliability & Graceful Shutdown (`apps/worker`)

### Canonical Queue Registry

| Queue Name | Job Names | Concurrency | Max Attempts & Backoff | DLQ / Recovery Policy |
|---|---|---|---|---|
| `outbox-relay` | `dispatch.outbox` | 10 | Repeatable poll (1s fallback) + immediate trigger; 10 retries | Marks failed after max attempts; alerts ops; never dropped |
| `webhook-ingestion` | `webhook.process` | 20 | 5 attempts, exponential (2s, 4s, 8s, 16s, 32s) | Persists failure in `job_failures`; replayable via `/platform/webhooks` |
| `message-outbound` | `message.send` | 15 (rate-limited per `channelConnectionId`) | 4 attempts, exponential (5s, 20s, 60s, 180s) | Never retries on `4xx` Meta policy errors (`24h window closed`); marks `FAILED` with actionable error |
| `message-sync` | `channel.sync_profile`, `channel.token_check` | 5 | 3 attempts, exponential | Marks connection `DEGRADED`/`EXPIRED` on 401/190 |
| `cod-verification` | `verification.callback_due`, `verification.sla_warn` | 5 | 3 attempts | Alerts Team Lead if callback missed |
| `courier-booking` | `shipment.book`, `shipment.reconcile` | 5 (per-order distributed lock) | 3 attempts ONLY for `book`; `reconcile` polls provider before retry | On timeout sets `UNKNOWN/PENDING_RECONCILIATION`; **never blind-retries booking without checking `status_by_invoice`/order ref** |
| `courier-tracking` | `shipment.poll_tracking` | 10 | 4 attempts | Runs every 30–60 min for active non-webhook couriers |
| `automation-execution` | `workflow.evaluate`, `workflow.step` | 10 | 3 attempts | Enforces `maxDepth = 5` & loop guard (`visited_nodes` + cooldown) |
| `ai-assistance` | `ai.suggest_reply`, `ai.summarize`, `ai.classify` | 5 | 2 attempts (15s timeout) | Failure degrades gracefully; inbox stays 100% functional manually |
| `subscription-billing` | `billing.generate_renewals`, `billing.check_grace` | 3 | 5 attempts | Idempotent per `(subscription_id, billing_period_start)` |
| `notifications` | `notify.email`, `notify.sms`, `notify.whatsapp`, `notify.push` | 15 | 5 attempts, exponential | Separate delivery attempt log; non-blocking to core order transactions |
| `report-generation` | `report.export` | 2 | 2 attempts (120s timeout) | Streams to R2 private bucket; expires link after 24h |
| `data-export` | `privacy.export_bundle`, `privacy.anonymize` | 1 | 3 attempts | Requires approved `data_requests` record |

### Reliability & Graceful Shutdown Rules
- **Distributed Locking:** Order confirmation stock adjustment, courier booking (`lock:shipment:order:{orderId}`), and invoice issuance acquire short-lived Redis locks (`SET key val NX PX 15000`) plus PostgreSQL row locks (`SELECT ... FOR UPDATE`).
- **Circuit Breakers:** Outbound HTTP clients (Meta, Couriers, AI) track sliding error windows in Redis; if failure rate exceeds threshold (e.g., 50% over 20 requests), circuit opens for 60s, marks integration `DEGRADED`, and directs operators to manual fallback.
- **Graceful Shutdown:** Both `apps/api` and `apps/worker` handle `SIGTERM` / `SIGINT` via `app.enableShutdownHooks()`:
  1. Mark `/health/ready` as `503 Service Unavailable`.
  2. Stop accepting new HTTP connections and pause BullMQ workers (`worker.close()` waits for active jobs up to 25s).
  3. Drain Socket.IO clients cleanly.
  4. Close Redis and `pg.Pool` connections cleanly before exit.
