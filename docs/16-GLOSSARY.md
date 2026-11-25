# 16 — Shared Glossary

| Term | Canonical Meaning in Operix BD |
|---|---|
| **Tenant** | One independent seller/client business operating on Operix BD; primary data isolation boundary (`tenant_id`). |
| **Platform Internal Data** | Records owned by Operix itself (CRM prospects/leads, sales campaigns, Operix expenses, payroll), distinct from tenant-owned data. |
| **Client Portal** | Tenant-scoped web interface (`/portal/*`) for seller owners, managers, staff, and finance viewers. |
| **Staff Workspace** | Internal multi-client operations workspace (`/app/*`) used by Operix employees under explicit assignments. |
| **Platform Console** | Global system administration surface (`/platform/*`) restricted to `PLATFORM_OWNER` / `PLATFORM_ADMIN`. |
| **Staff-Client Assignment** | Explicit database link (`staff_client_assignments` / `team_client_assignments`) authorizing an Operix employee to access a specific client tenant. |
| **Unified Inbox** | Single three-panel workspace uniting Facebook Messenger, Instagram Messaging, Website Live Chat, and WhatsApp Business conversations. |
| **Channel Connection** | Authorized link between a tenant and an external social/messaging account storing only a secret reference (never social passwords). |
| **PSID / IGSID / WABA** | Facebook Page-Scoped ID (`PSID`), Instagram-Scoped ID (`IGSID`), and WhatsApp Business Account (`WABA`). |
| **Embedded Signup** | Official Meta popup OAuth flow allowing sellers to connect their WhatsApp Business Account without sharing credentials. |
| **24-Hour Messaging Window** | Meta policy window (24h from last customer message) during which standard free-form replies are allowed on Messenger, Instagram, and WhatsApp. |
| **`HUMAN_AGENT` Tag** | Meta Messenger/Instagram policy tag extending human support replies up to 7 days; strictly requires App Review and manual agent intervention (never automation). |
| **Webhook** | Provider-to-Operix HTTPS callback (`X-Hub-Signature-256` signed for Meta) ingested, verified, deduplicated, and processed asynchronously. |
| **Idempotency Key** | Client-supplied unique header (`Idempotency-Key`) preventing duplicate side effects across retries (orders, bookings, payments). |
| **Reconciliation** | Verifying actual provider state (courier booking, payment transaction) before retrying an `UNKNOWN` outcome. |
| **COD** | Cash on Delivery — payment collected by the courier upon physical parcel delivery to the buyer. |
| **RTO** | Return to Origin — parcel returned to the seller/warehouse after failed delivery attempts or buyer refusal. |
| **Minor Unit (BDT Poysha)** | Smallest currency unit stored as `BIGINT`: `100 poysha = 1.00 BDT` (e.g., BDT 70.00 = `7000`). |
| **Maker-Checker** | Control requiring two distinct authorized actors to initiate/create and approve/execute sensitive financial or policy actions. |
| **RLS** | PostgreSQL Row-Level Security enforcing tenant row isolation inside the database engine via `SET LOCAL app.current_tenant_id`. |
| **Outbox Pattern** | Persisting `outbox_events` in the same ACID PostgreSQL transaction as business data before dispatching to BullMQ/WebSockets. |
| **Dead-Letter Queue (DLQ)** | Queue/failure log (`job_failures`) holding jobs that exhausted automatic retries and require operator inspection/reconciliation. |
| **Token Family** | Linked chain of rotated refresh tokens (`refresh_tokens.family_id`) revoked in full upon reuse detection. |
| **Blind Index (`phone_search_hash`)** | Keyed HMAC-SHA256 hash of normalized `+8801XXXXXXXXX` enabling encrypted PII duplicate checks without exposing plaintext numbers. |
| **Standard Schema** | TypeScript validation contract standard supported natively by NestJS 12 (`nestjs-zod`) enabling shared Zod schemas across API and UI. |
| **PDPA 2026** | Bangladesh Personal Data Protection Act, 2026 (Act No. 63 of 2026) governing consent, security safeguards, breach duties, and data rights (requires legal review prior to launch). |
| **BTRC A2P SMS** | Bangladesh Telecommunication Regulatory Commission rules requiring registered Masking Sender IDs, approved aggregators, and opt-in compliance for automated SMS. |
| **SLA / QA** | Service Level Agreement (response/resolution deadlines under tenant business calendar) and Quality Assurance (versioned checklist scoring). |
| **MRR / CAC / CSAT** | Monthly Recurring Revenue, Customer Acquisition Cost, and Customer Satisfaction rating. |
