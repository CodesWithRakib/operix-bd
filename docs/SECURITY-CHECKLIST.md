# Security Verification Checklist

Use this checklist before every PR merge, phase sign-off, and production release.

## A. Per-PR Security Gate
- [ ] Every new API endpoint has `@RequirePermissions(...)` or explicit documented `@Public()` annotation.
- [ ] Tenant-owned routes read `tenantId` solely from verified `TenantMembershipGuard` context (`X-Tenant-Id`), never from body/query without membership proof.
- [ ] Database queries run inside `TenantDbService.withTenant(tenantId, ...)` triggering PostgreSQL RLS.
- [ ] All request DTOs validated by `@operix/contracts` Zod schema (no raw unvalidated `req.body` access).
- [ ] No SQL string interpolation (`sql.raw(...)` forbidden on user inputs).
- [ ] Sensitive mutations emit redacted `audit_logs` entry.
- [ ] Financial / booking / refund endpoints require `Idempotency-Key` and enforce maker-checker where applicable.
- [ ] Client-facing DTOs explicitly strip `internal_notes`, `is_internal_note`, `is_client_visible=false`, and encrypted secrets.
- [ ] New secrets/tokens are never hardcoded, logged, or returned to frontend.

## B. Pre-Phase & Pre-Production Security Gate
- [ ] Negative cross-tenant isolation tests pass (Tenant A token cannot read/write/export Tenant B records).
- [ ] Scope escalation tests pass (`OPERATIONS_EXECUTIVE` cannot access unassigned tenant or unassigned conversation; `QA_REVIEWER` cannot mutate source order/message; `FINANCE_MANAGER` cannot send customer inbox messages).
- [ ] Employee termination test passes: revoked session/access/refresh token rejected immediately (`401`).
- [ ] Refresh token reuse test passes: replaying old refresh token revokes entire `family_id` and creates `security_events` alert.
- [ ] Privileged role MFA enforcement verified (`PLATFORM_OWNER`, `PLATFORM_ADMIN`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER`).
- [ ] Webhook signature test passes: tampered body or invalid `X-Hub-Signature-256` rejected (`401`/`403`) and logged.
- [ ] File upload security test passes: spoofed `.jpg` containing HTML/script fails magic-byte check; R2 bucket is private and expired signed URLs return `403`.
- [ ] `pnpm audit --audit-level=high` contains zero unmitigated high/critical vulnerabilities.
- [ ] Legal review items (PDPA 2026 DPA, BTRC SMS registration, VAT invoicing) signed off by Product Owner before live customer launch.
