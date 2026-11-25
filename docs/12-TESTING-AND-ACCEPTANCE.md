# 12 — Testing & Acceptance Criteria Overview

**Detailed Test Catalogue (`TEST-001`–`TEST-140`):** [TEST-STRATEGY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/TEST-STRATEGY.md)  
**Requirement Traceability Matrix:** [REQUIREMENT-TRACEABILITY.md](file:///C:/Sofof_tech_2026/operix-bd/docs/REQUIREMENT-TRACEABILITY.md)  
**Release Sign-Off Gates:** [RELEASE-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/RELEASE-CHECKLIST.md)

---

## 1. Test Pyramid Summary (Vitest + Playwright + k6)

- **Unit Tests:** Server-side BDT poysha pricing, order/lead/ticket state machines, `SlaClockService` calendar arithmetic, RBAC/scope evaluation, Meta raw-body HMAC verification, AI PII redaction, workflow loop guard (`maxDepth = 5`).
- **Integration Tests:** Real PostgreSQL 18 + `FORCE ROW LEVEL SECURITY` under `operix_app`, Redis/BullMQ queue & DLQ behavior, webhook deduplication, payment/courier idempotency & `UNKNOWN` reconciliation, R2 magic-byte file verification, multi-instance Socket.IO Redis pub/sub.
- **Contract Tests:** `@operix/contracts` Zod schemas matched against OpenAPI Swagger spec and external provider webhook/response fixtures.
- **Frontend & Accessibility Tests:** React Testing Library + Playwright `@axe-core/playwright` (WCAG 2.1 AA), `bn`/`en` key parity, 5 UI states (`loading`, `empty`, `error`, `forbidden`, `success`).
- **E2E Tests:** Complete user journeys (`03-USER-JOURNEYS.md`) across `/app`, `/portal`, `/platform`, and `apps/widget`.
- **Non-Functional & Chaos Tests:** k6 200-user load (`p95 < 500 ms`), Redis temporary drop outbox replay, worker `SIGTERM` drain, live PG backup restore drill.

---

## 2. Mandatory Security & Reliability Verification Highlights

- Tenant A cannot read, mutate, export, or join WebSocket rooms for Tenant B (`TEST-016`, `063`, `121`, `124`).
- `staff_client_assignments` restricts Operix executives strictly to explicitly assigned client tenants (`TEST-052`).
- `QA_REVIEWER` cannot mutate source orders/messages (`TEST-057`); `FINANCE_MANAGER` cannot send customer inbox messages (`TEST-122`); `SALES_AGENT` cannot browse client customer PII (`TEST-081`).
- Employee termination revokes active sessions and refresh tokens immediately (`TEST-051`); refresh token reuse revokes the entire `family_id` (`TEST-106`).
- Client Portal never receives `internal_notes` (`TEST-016`, `062`) or `support_messages.is_internal_note = true` (`TEST-110`, `112`).
- Courier/payment timeouts persist `UNKNOWN` (`reconciliation_required = true`) rather than false success (`TEST-034`, `075`).
- Notification failures never roll back core domain transactions (`TEST-126`).

---

## 3. Definition of Production-Ready

A module or phase is production-ready only when it passes Gates A–E in [RELEASE-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/RELEASE-CHECKLIST.md): validated implementation, server-side RBAC + RLS, audited mutations, error/retry/recovery behavior, monitoring/alerts, tested backup restoration, external provider approvals or active manual fallbacks, and passing automated tests after the final edit.
