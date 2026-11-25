# PHASE-03 — Authentication, Authorization & User Management

### A. Phase Overview
- **Objective:** Implement complete identity, cookie/Bearer JWT auth, rotating refresh tokens with reuse detection, TOTP MFA for privileged roles, RBAC (`roles`, `permissions`, `role_permissions`, `user_roles`), session revocation, password reset, and Auth UI pages (`MOD-018` core, `MOD-020` RBAC base, `MOD-009` offboarding session revocation).
- **Business Value:** Secures all application surfaces (`/app`, `/portal`, `/platform`) before building domain workflows.
- **Scope:** `DB-001`–`DB-006`, `DB-012`–`DB-015`; `API-001`–`API-013`, `API-142`, `API-149`; `UI-001`–`UI-005` + `/app/settings/{profile,security,roles,permissions,audit-logs}`.
- **Dependencies:** `PHASE-02`.
- **Expected Deliverables:** Working login, MFA enrollment/challenge, refresh rotation, session revocation, password reset, full 13-role + `PERM-001`–`105` seeded RBAC matrix, and global `APP_GUARD` pipeline.
- **Estimated Complexity:** High.
- **External Blockers:** None (local email sends via Mailpit until production email provider configured in `PHASE-19`/`22`).

### B. Exact Implementation Scope
- **Must Be Implemented:** Argon2id hashing, HttpOnly `operix_access` + `operix_refresh` cookies, `CsrfGuard` double-submit token, refresh token family rotation & reuse detection, TOTP MFA (`otplib` / RFC 6238 + hashed backup codes), global `JwtAuthGuard` (with Redis `revoked_sid` check), `PermissionGuard`, `@RequirePermissions()`, `@AllowPlatformOnly()`, Auth UI pages (`UI-001`–`005`), Security Settings & Audit Log viewer (`UI-059`).
- **Must NOT Be Implemented:** Tenant-specific operational CRM/Orders/Inbox (`PHASE-04`+), Client Portal business screens (`PHASE-17`).
- **Reuses:** `TenantDbService`, `AuditService`, `OutboxService`, `AesGcmService` from `PHASE-02`.
- **Later Phases Depending on This Phase:** `PHASE-04`–`PHASE-23`.

### C. Backend Tasks
1. Implement `AuthModule` (`auth.controller.ts`, `auth.service.ts`, `token.service.ts`, `mfa.service.ts`, `password-reset.service.ts`).
2. Enforce mandatory TOTP MFA check during login for `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER` (and configurable for tenants): return `mfaRequired: true, mfaToken` until `POST /auth/mfa/verify` completes.
3. Implement `RefreshTokensService`: atomic DB transaction consumes old token (`replaced_by_token_id`) and issues sibling in same `family_id`; if `used_at IS NOT NULL`, immediately revoke entire `family_id` + `user_sessions` + Redis `revoked_sid` + insert `HIGH` `security_events` (`REFRESH_TOKEN_REUSE_DETECTED`).
4. Implement `AccessControlModule` (`roles`, `permissions`, `role_permissions`, `user_roles`, `PermissionGuard`, `ScopeEvaluator`).
5. Register global `APP_GUARD` order: `JwtAuthGuard` -> `CsrfGuard` -> `PermissionGuard` (respecting `@Public()`).
6. Implement `API-011` (`GET /auth/sessions`), `API-012` (`DELETE /auth/sessions/:id`), `API-142` (`GET /audit-logs`), `API-149` (`GET/PATCH /admin/users`).

### D. Frontend Tasks
1. Build Auth route group `(auth)` pages: `UI-001` (`/login`), `UI-002` (`/forgot-password`), `UI-003` (`/reset-password`), `UI-004` (`/mfa/verify`), `UI-005` (`/invite/accept`) using React Hook Form + `@operix/contracts` Zod schemas.
2. Implement RTK Query `fetchBaseQuery` mutex wrapper handling automatic `401` -> single `POST /auth/refresh` -> retry original query (or redirect `/login` cleanly on refresh failure).
3. Build initial Staff Shell layout `(staff)/app/layout.tsx` & Settings sub-pages: Profile (`UI-059`), Security (TOTP QR setup + backup codes + Active Sessions list with Revoke button), Roles/Permissions Viewer, and Audit Logs cursor-paginated table.

### E. Database Tasks
1. **Migration `0003_auth_and_rbac.sql`:** Create `DB-001` (`users`), `DB-002` (`user_sessions`), `DB-003` (`refresh_tokens`), `DB-004` (`mfa_methods`), `DB-005` (`password_reset_tokens`), `DB-006` (`user_invitations`), `DB-012` (`roles`), `DB-013` (`permissions`), `DB-014` (`role_permissions`), `DB-015` (`user_roles`).
2. **Idempotent RBAC Seed:** Seed all 13 human roles + 2 system identities, all `PERM-001`–`PERM-105`, and full `role_permissions` default matrix (`05-PERMISSIONS-RBAC.md` §4).
3. Dev-only seed: initial `PLATFORM_OWNER` account for local login (credentials documented in `.env.example` / seed output, disabled in production).

### F. Integration Tasks
- **Ready to Implement:** Local Mailpit SMTP adapter for password reset & invitation links during dev/staging.

### G. Testing Tasks
- **Unit (`TEST-103`–`104`):** Password strength + Argon2id verification; TOTP verification; RBAC permission/scope resolver.
- **Integration (`TEST-106`, `TEST-117`):**
  - Refresh token reuse attack revokes `family_id` & `user_sessions` and logs `security_events`.
  - Revoking a session (`DELETE /auth/sessions/:id`) immediately blocks subsequent request with that valid JWT (`401`).
  - Calling `/admin/users` as non-admin returns `403 PERMISSION_DENIED`.
  - Unverified MFA privileged token rejected from `/admin/*` (`403 MFA_REQUIRED`).
- **Frontend & E2E (`TEST-107`):** Playwright login -> MFA verify -> view sessions -> revoke other session -> forgot/reset password flow.

### H. File-Level Implementation Guidance
```text
apps/api/src/modules/
  auth/{auth.module.ts, auth.controller.ts, auth.service.ts, token.service.ts, mfa.service.ts, guards/{jwt-auth.guard.ts, csrf.guard.ts}}
  access-control/{access-control.module.ts, permission.guard.ts, roles.service.ts, permissions.seed.ts}
apps/web/src/
  app/(auth)/{login,forgot-password,reset-password,mfa/verify,invite/accept}/page.tsx
  app/(staff)/app/settings/{profile,security,roles,permissions,audit-logs}/page.tsx
  features/auth/{api/auth.api.ts, components/*}
```

### I. Acceptance Criteria
1. All 105 permission keys and 13 roles seeded deterministically.
2. Refresh rotation, reuse revocation, session kill-switch, and privileged MFA verified by integration tests.
3. Auth UI screens support `bn` and `en` with accessible labels and rate-limit feedback.

### J. Definition of Done
- [ ] `DB-001`–`006`, `DB-012`–`015` migrated & seeded cleanly.
- [ ] Global guards active; zero unprotected accidental endpoints.
- [ ] `API-001`–`013`, `API-142`, `API-149` documented in Swagger.
- [ ] Auth & security UI screens complete in all 5 states.
- [ ] Security tests (MFA, reuse detection, revocation, RBAC denial) passing.
- [ ] Lint, typecheck, build, and CI green.

### K. Handoff to `PHASE-04`
- **Available:** Authenticated sessions, `@CurrentUser()`, `@RequirePermissions()`, `@AllowPlatformOnly()`, `AuditService`, `user_invitations`.
- **Must Remain Stable:** `operix_access`/`operix_refresh` cookie names, CSRF header protocol, `PERM-001`–`PERM-105` keys.
- **Next Prerequisites:** Seeded roles & permissions ready for tenant membership & client onboarding.
