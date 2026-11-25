# MOD-018 (`M18`) — Security, Privacy & Audit

**Execution Phase:** `PHASE-02`/`03` (Foundation) & `PHASE-20` (Hardening, Data Requests, API Keys) | **Requirements:** `REQ-103`–`REQ-108` | **Database Tables:** `DB-001`–`DB-006`, `DB-012`–`DB-015`, `DB-019`, `DB-020`, `DB-113`–`DB-115`

---

## 1. Module Purpose
Enforces platform-wide authentication, RBAC/scope evaluation, PostgreSQL RLS tenant isolation, secret & PII encryption, PII masking, append-only security/audit trails, API keys, consent records, secure R2 file verification, and approved PDPA-aligned data export and deletion workflows.

## 2. Business Objectives
- Prevent cross-tenant data leakage, account takeovers, and unapproved bulk data exfiltration.
- Establish forensic auditability and structured privacy operations ready for Bangladesh PDPA 2026 legal review.

## 3. Actors & Permissions
- `PLATFORM_OWNER`, `PLATFORM_ADMIN`: `PERM-098`–`PERM-102` (`security.audit.read`, `sessions.revoke`, `data_requests.*`, `api_keys.manage`).
- `CLIENT_OWNER`: `PERM-098` (own tenant audit logs), `PERM-100` (request export/deletion for own tenant subject).
- `QA_REVIEWER`, `FINANCE_MANAGER`, `OPERATIONS_MANAGER`: `PERM-098` (Scoped read).
- **All Users:** Manage own MFA (`API-009`–`010`) and active sessions (`API-011`–`012`).

## 4. Functional Requirements
- `REQ-103`: Enforce multi-tenant isolation across API guards, `TenantDbService`, PostgreSQL `FORCE ROW LEVEL SECURITY`, BullMQ jobs, Socket.IO rooms, and R2 keys.
- `REQ-104`: `argon2id` passwords, rotating refresh tokens (`family_id` reuse detection), mandatory TOTP MFA for privileged roles, and instant Redis-backed session revocation.
- `REQ-105`: Envelope `AES-256-GCM` encryption for customer phones/emails/addresses and provider tokens, HMAC-SHA256 blind search hash, and role-based PII masking.
- `REQ-106`: Append-only, field-redacted `audit_logs` and `security_events` protected from `UPDATE`/`DELETE` via PostgreSQL role privileges.
- `REQ-107`: Maker-checker `data_requests` (`EXPORT` | `DELETION`) exporting tenant/customer bundles cleanly or executing PII anonymization while preserving immutable financial/audit requirements.
- `REQ-108`: Private Cloudflare R2 storage, magic-byte file inspection (`file-type`), randomized object keys, and short-lived signed URLs (`5–15 min`).

## 5. Detailed User Stories
- As a **Platform Owner**, when an executive's laptop is lost, I view their active sessions in `/app/settings/security` and revoke all sessions immediately.
- As a **Client Owner**, I submit a Customer Data Deletion request (`API-143`); an authorized Privacy/Platform Admin approves it (`requested_by <> approved_by`), triggering asynchronous anonymization of the buyer's name/phone/address while retaining immutable invoice/order accounting totals.

## 6. Complete User Workflows
1. **Audit Logging (`AuditService`):** Intercepted or explicitly called inside the domain DB transaction -> sanitizes sensitive keys (`password`, `token`, `secret`, `encrypted_*`, full PII) -> inserts `audit_logs` (`actorUserId`, `actorType`, `action`, `entityType`, `entityId`, `beforeData`, `afterData`, `reason`, `requestId`, `ipAddress`).
2. **Data Export / Deletion (`API-143`):** Requester creates `data_requests` (`REQUESTED`) -> distinct approver (`requested_by <> approved_by`) approves (`APPROVED`) -> enqueues BullMQ `data-export` job -> worker builds encrypted/zipped JSON+CSV bundle in private R2 (`EXPORT`) OR irreversibly wipes `primary_phone_encrypted`, `email_encrypted`, `default_address_encrypted`, `phone_search_hash`, `display_name = 'Deleted Customer'`, and customer identities (`DELETION`) -> marks `COMPLETED` + logs `audit_logs`.

## 7. Frontend Pages & Components
- `UI-001`–`005` Auth screens, `UI-059` `/app/settings/{security,roles,permissions,audit-logs}`, `UI-085` `/platform/security-events`, `UI-086` `/platform/audit-logs`.

## 8. Backend Modules & Services
- `modules/auth/`, `modules/access-control/`, `modules/security/` (`data-requests.service.ts`, `api-keys.service.ts`, `consents.service.ts`, `privacy.processor.ts`), `core/audit/`, `core/crypto/` (`AesGcmService`, `BlindIndexService`), `core/storage/`.

## 9. Database Entities & Relationships
- `DB-001`–`006`, `DB-012`–`015`, `DB-019` `audit_logs`, `DB-020` `security_events`, `DB-113` `consent_records`, `DB-114` `data_requests`, `DB-115` `api_keys`.

## 10. API Endpoints
`API-001`–`API-013`, `API-142`, `API-143`, `API-151`, `API-152`.

## 11. Request DTOs
- `LoginDto`, `VerifyMfaDto`, `CreateDataRequestDto`, `DecideDataRequestDto`, `CreateApiKeyDto`.

## 12. Response DTOs
- `AuditLogDto` (redacted), `SecurityEventDto`, `DataRequestDto`, `ApiKeyCreatedDto` (returns plaintext key once; subsequent reads return `keyPrefix` only).

## 13. Validation Rules
- Passwords `>= 12` chars; TOTP 6 numeric digits; `DataRequest` `approved_by <> requested_by` enforced in DB `CHECK` constraint.

## 14. Business Rules
- Audit logs cannot be updated or deleted by `operix_app` DB role (`REVOKE UPDATE, DELETE ON audit_logs, security_events`).
- Data deletion anonymizes PII cleanly without breaking foreign keys on historical `orders`, `invoices`, or `courier_settlements`.

## 15. State Transitions
- `data_requests`: `REQUESTED` -> `APPROVED` | `REJECTED`; `APPROVED` -> `PROCESSING` -> `COMPLETED` | `FAILED`.

## 16. Error & Edge Cases
- Refresh token replayed after rotation -> entire `family_id` revoked + `401` + `HIGH` `security_events` alert.
- File uploaded with `.png` extension containing `<svg><script>` -> `file-type` magic-byte check rejects upload (`422 VALIDATION_ERROR`).

## 17. Loading, Empty, Success & Failure UI States
- MFA QR setup wizard with printable 8 backup codes (shown once with copy confirmation); Audit table cursor pagination + diff modal.

## 18. Notifications & Events
- `security.mfa_enabled`, `security.token_reuse_alert`, `security.data_request_completed`.

## 19. Background Jobs
- `data-export` (`privacy.export_bundle`, `privacy.anonymize`), nightly expired token/session purge.

## 20. Security & Tenant-Isolation Requirements
- Core owner of `10-SECURITY-PRIVACY-COMPLIANCE.md` & `SECURITY-CHECKLIST.md`; cross-tenant negative suite mandatory.

## 21. Audit Logging Requirements
- Every auth, role, session, secret, API key, consent, and data-request action recorded.

## 22. Unit Tests
- `TEST-103` (Unit): `AesGcmService` encrypt/decrypt round-trip + key-version rotation + `BlindIndexService` deterministic normalized hash.
- `TEST-104` (Unit): `AuditService` log redactor strips passwords, bearer tokens, secrets, and raw keys from `before_data`/`after_data`.

## 23. Integration Tests
- `TEST-105` (Integration): PostgreSQL `operix_app` role fails with permission error if attempting `UPDATE` or `DELETE` on `audit_logs`.
- `TEST-106` (Integration): Replaying rotated refresh token revokes `family_id` & `user_sessions` and inserts `security_events`; maker-checker blocks self-approved `data_requests`.

## 24. E2E Tests
- `TEST-107` (Frontend): Privileged user login enforces TOTP setup/verify screen (`UI-004`) before accessing `/platform`.
- `TEST-108` (E2E): Create Data Deletion request -> distinct admin approves -> BullMQ anonymizes customer PII -> historical order financials remain intact.

## 25. Acceptance Criteria
- Append-only access-controlled security logs; zero committed/logged secrets; automated negative tenant isolation tests passing; data export/deletion tracked & verified; restore drill tested.

## 26. Dependencies on Other Modules
- Foundation dependency for ALL 20 modules (`MOD-001`–`MOD-020`).

## 27. External Integration Dependencies
- Hosting Secret Manager; Cloudflare R2 private bucket; BD legal counsel sign-off on PDPA 2026 retention schedules.

## 28. Definition of Done
- `DB-001`–`006`, `DB-012`–`020`, `DB-113`–`115` migrated with RLS + `REVOKE UPDATE/DELETE`, `SECURITY-CHECKLIST.md` verified, `TEST-103`–`108` passing.
