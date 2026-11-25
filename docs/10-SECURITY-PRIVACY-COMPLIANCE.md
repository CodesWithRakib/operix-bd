# 10 — Security, Privacy & Compliance Architecture

**Disclaimer:** This is an engineering security architecture baseline, **not legal advice**. Operix BD must obtain qualified Bangladesh legal, tax, and employment counsel review before production launch—specifically regarding the **Personal Data Protection Act, 2026 (Act No. 63 of 2026)**, **BTRC A2P SMS regulations**, and **VAT/tax invoicing rules**.

**Actionable Verification Checklist:** [SECURITY-CHECKLIST.md](file:///C:/Sofof_tech_2026/operix-bd/docs/SECURITY-CHECKLIST.md)

---

## 1. Threat Model (8 Primary Threat Vectors & Mitigations)

| Threat Vector | Attack Surface / Scenario | Architectural Controls & Mitigations |
|---|---|---|
| **1. Malicious Tenant / IDOR** | User in Tenant A guesses UUID of Tenant B's order/customer or alters `tenantId` in request body | `TenantMembershipGuard` validates `X-Tenant-Id` strictly against `tenant_members` / `staff_client_assignments`; service methods never accept auth `tenantId` from body; **PostgreSQL RLS** (`FORCE ROW LEVEL SECURITY`) blocks cross-tenant queries at DB engine level; automated negative cross-tenant integration tests (`TEST-010`–`TEST-014`). |
| **2. Compromised / Rogue Agent** | Disgruntled or terminated employee accesses client inbox, exports bulk customer phones, or abuses PII | Immediate offboarding revokes `user_sessions` + Redis `revoked_sid` cache; PII masked (`017****5678`) unless explicit `PERM-031`; bulk customer export (`PERM-034`) requires manager permission & logs audit trail; `staff_client_assignments` restricts staff strictly to assigned clients. |
| **3. Account Takeover (ATO)** | Credential stuffing, session hijacking, stolen refresh token | `argon2id` password hashing (`64 MiB`), strict login rate limits (`10/5m`), mandatory **TOTP MFA** for privileged roles, HttpOnly Secure cookies + CSRF double-submit, rotating single-use refresh tokens with **token-family reuse revocation** + `security_events` alert. |
| **4. Webhook Forgery & Replay** | Attacker posts fake Meta/WhatsApp/Courier/SSLCommerz webhook to inject messages or fake paid invoices | Raw-body cryptographic `X-Hub-Signature-256` verification (`crypto.timingSafeEqual`), IPN server-to-server gateway validation (`SSLCommerz` `val_id`), unique `(provider, external_event_id)` deduplication, 1 MB payload cap, monitoring alert on invalid-signature spikes. |
| **5. Duplicate Payment / Order / Booking** | Double-click or network retry submits duplicate order, courier parcel, or refund | Mandatory `Idempotency-Key` + payload SHA-256 hash stored in `idempotency_keys`; Redis distributed locks on booking/stock; maker-checker DB constraint (`created_by <> approved_by`) on adjustments/refunds/data requests. |
| **6. Unauthorized Data Access / Note Leak** | Client user sees Operix internal coaching/staff notes (`internal_notes` or `support_messages.is_internal_note`) | Separate database tables/columns + DTO serializer projection explicitly omits internal notes on `/portal/*` and client-scoped endpoints (`403` on `/notes` for client roles). |
| **7. Malicious File Upload** | Attacker uploads disguised SVG/HTML XSS script or malware into inbox attachment or return evidence | Extension + MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `audio/mpeg`, `video/mp4`) **plus server/worker magic-byte header verification** (`file-type`), randomized R2 object keys, `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`, private bucket + 5–15 min signed URLs only. |
| **8. Token / Credential Leakage** | Meta Page token, Courier Secret-Key, or customer phone leaked in logs, Sentry, Git, or UI responses | Secrets stored in hosting Secret Manager; per-tenant tokens encrypted (`AES-256-GCM` with versioned key); Pino log redaction strips `authorization`, `cookie`, `password`, `token`, `secret`, `encrypted_*`; `channel_credentials` and `courier_accounts` never returned in API responses. |

---

## 2. OWASP Top 10 Engineering Controls

- **Broken Access Control (A01):** Deny-by-default `APP_GUARD` pipeline (`JwtAuthGuard` -> `TenantMembershipGuard` -> `PermissionGuard` -> `EntitlementGuard`) + PostgreSQL RLS + scope checks.
- **Cryptographic Failures (A02):** TLS 1.2/1.3 everywhere; `argon2id` passwords; `AES-256-GCM` PII & channel secret encryption; HMAC-SHA256 blind index (`phone_search_hash`) with separate secret pepper; managed PG encryption at rest.
- **Injection (A03):** Parameterized queries exclusively via Drizzle ORM (`sql` tagged template parameterization); never string-concatenate SQL; strict Zod `.strict()` DTO validation.
- **Insecure Design (A04):** Maker-checker controls on financial adjustments, refunds, expenses, and data deletion; AI human-in-the-loop gate (`ADR-009`); `UNKNOWN` state for uncertain courier/payment outcomes.
- **Security Misconfiguration (A05):** Helmet security headers (`CSP`, `HSTS`, `X-Frame-Options: DENY` for main app, restricted `frame-ancestors` only if widget uses iframe), CORS strict origin allowlists, Swagger disabled or auth-gated in production.
- **Vulnerable Components (A06):** `pnpm audit` + Dependabot/Renovate in CI blocking critical CVEs.
- **Identification & Auth Failures (A07):** TOTP MFA, session listing/revocation, refresh token rotation, reset token single-use expiry (15 min).
- **Software & Data Integrity Failures (A08):** Signed webhooks, CI artifact integrity, append-only `audit_logs` (`REVOKE UPDATE, DELETE` from `operix_app` DB role).
- **Logging & Monitoring Failures (A09):** Correlation IDs, append-only `security_events` for failed logins, token reuse, invalid signatures, permission denials, and data exports.
- **SSRF (A10):** Webhook callback/OAuth redirect URLs allowlisted strictly against verified provider domains; disallow arbitrary user-supplied URL fetching from API/worker.

---

## 3. Bangladesh Regulatory & Data Governance Checklist (Legal Review Required)

1. **Bangladesh Personal Data Protection Act, 2026 (Act No. 63 of 2026):**
   - Document Operix BD vs Client Seller roles (data processor vs data fiduciary responsibilities) in signed Service Agreements (`service_agreements`) and Data Processing Addenda (DPA).
   - Capture explicit, revocable consent (`consent_records`) before WhatsApp marketing templates, promotional SMS, website widget tracking, or publishing client testimonials.
   - Implement approved Data Export (`PORTABILITY`) and Data Deletion / Anonymization (`ERASURE`) workflows via `data_requests` (preserving statutory/accounting invoices where legally required — confirm exact statutory retention duration with BD counsel).
   - Implement breach assessment & notification SOP (`14-PRODUCTION-RUNBOOK.md` P0 flow).
2. **BTRC A2P SMS & Telecom Compliance:**
   - Do not send automated SMS until integrated with a BTRC-listed aggregator using a formally registered Masking Sender ID (transactional) or compliant non-masking promotional windows + NDNC scrubbing.
3. **Call Recording Prohibition Default:**
   - Voice call recording is **disabled (`false`) by default** (`MOD-005`). Enabling recording in any future telephony extension requires separate legal counsel approval, automated consent announcement, encrypted storage, and strict retention purge.
4. **Client Offboarding & Retention:**
   - On tenant offboarding (`OFFBOARDED`): revoke channel credentials and purge `channel_credentials`, freeze portal login, offer 30-day authorized final export window, anonymize non-statutory customer PII on schedule while retaining tax/billing audit records per legal guidance.
