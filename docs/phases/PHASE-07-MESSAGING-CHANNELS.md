# PHASE-07 — Messaging Channels & Provider Integrations

### A. Phase Overview
- **Objective:** Implement `ChannelsModule`, `WebhooksModule`, and official adapters for **Facebook Messenger**, **Instagram Messaging**, and **WhatsApp Business Cloud API** (`MOD-003` channels), including OAuth / Embedded Signup connection flows, AES-encrypted secret storage, raw-body `X-Hub-Signature-256` webhook verification, deduplication, 24-hour messaging window / `HUMAN_AGENT` / WhatsApp template policies, and token expiry handling.
- **Business Value:** Connects sellers' real Meta & WhatsApp channels securely without ever collecting social account passwords (`ADR-008`).
- **Scope:** `DB-047`–`DB-049`; `API-041`–`API-046`; `UI-015`, `UI-074`, `UI-082` base; `integrations/messaging/`.
- **Dependencies:** `PHASE-06`.
- **Expected Deliverables:** Verified webhook ingestion pipeline (`< 1s` ack + deduplication), Meta Messenger/IG/WA adapters, `MessagingPolicyService`, OAuth/Embedded Signup UI cards with status & reauthorization guides.
- **Estimated Complexity:** Very High (External protocol rules + security boundaries).
- **External Blockers:** Live customer access requires **Meta Business Verification** + **Meta App Review** (`pages_messaging`, `instagram_manage_messages`, `HUMAN_AGENT`, `whatsapp_business_messaging`). Development Mode & Sandbox test accounts work immediately without blocking code delivery!

### B. Exact Implementation Scope
- **Must Be Implemented:** Raw-body capture middleware on `/webhooks/*`, `GET /webhooks/:provider/verify` handshake, `POST /webhooks/:provider/events` (`X-Hub-Signature-256` + `crypto.timingSafeEqual` + `webhook_events` deduplication + BullMQ `webhook-ingestion`), `MetaMessengerAdapter`, `InstagramAdapter`, `WhatsappCloudAdapter` (Graph API `v26.0`), OAuth callback state nonce verification, `channel_credentials` AES-256-GCM storage, `MessagingPolicyService` (24h window, `HUMAN_AGENT` <= 7d manual-only check, WhatsApp approved template requirement), `channel_connection` health states (`ACTIVE`, `DEGRADED`, `EXPIRED`, `REVOKED`), and Connection UI (`UI-015`/`UI-074`).
- **Must NOT Be Implemented:** Password-based scraping/unofficial clients (forbidden `ADR-008`), Website Live Chat JS bundle (`PHASE-08`).
- **Reuses:** `InboxService.ingestNormalizedEvent()`, `CustomersService`, `AesGcmService`, `OutboxService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-08`, `PHASE-12` (Automation/AI triggers), `PHASE-18` (Webhook Inspector `/platform/webhooks`), `PHASE-19` (WhatsApp notification templates).

### C. Backend Tasks
1. Configure Express/Nest raw-body preservation strictly on `/api/v1/webhooks/*` so JSON parser never alters bytes before `X-Hub-Signature-256` calculation.
2. Implement `WebhooksController` & `WebhooksService`:
   - `GET /webhooks/meta/verify`: validates `hub.mode === 'subscribe'` & `hub.verify_token`, echoes plain-text `hub.challenge`.
   - `POST /webhooks/meta/events`: computes HMAC-SHA256 over `req.rawBody` using `META_APP_SECRET` + `crypto.timingSafeEqual`; rejects invalid (`403` + logs `security_events` alert); extracts Meta entry/event IDs, inserts `webhook_events` (`ON CONFLICT (provider, external_event_id) DO NOTHING`), returns `200 EVENT_RECEIVED` in `< 1s`, enqueues `webhook-ingestion` job.
3. Implement `WebhookProcessor` (`apps/worker`): resolves `tenant_id` **exclusively** via `channel_connections (channel, external_account_id)` -> normalizes inbound text, attachments, delivery/read receipts (`mids` / `watermark`), and postbacks -> delegates to `InboxService.ingestNormalizedEvent()`.
4. Implement `ChannelsService`: OAuth state token in Redis (`10 min` TTL, bound to `tenantId + userId`) -> callback exchanges token -> encrypts Page/System token in `channel_credentials` -> calls `/{id}/subscribed_apps` -> saves `PENDING_APPROVAL` or `ACTIVE`.
5. Implement `MessagingPolicyService`: blocks sends if `last_customer_message_at` > 24h unless manual human `useHumanAgentTag=true` (`< 7 days` & App Review feature flag enabled) OR WhatsApp `TEMPLATE`; handles Graph API `error.code = 190` by marking connection `EXPIRED` and pausing retries.

### D. Frontend Tasks
1. Build `UI-015` (`/app/clients/[id]/channels`) & `UI-074` (`/portal/settings/channels`):
   - Provider cards (Facebook Messenger, Instagram, WhatsApp Business) showing exact `connection_status` badge (`NOT_CONFIGURED`, `PENDING_APPROVAL`, `ACTIVE`, `EXPIRED`, `ERROR`), actionable setup checklist (clearly stating App Review / Professional IG prerequisites), "Connect via Meta" OAuth / Embedded Signup button, "Disconnect" confirmation modal.
2. Update Inbox Composer (`UI-023`) to display live 24h window countdown + `HUMAN_AGENT` / WhatsApp Template selector when window expires.

### E. Database Tasks
1. **Migration `0007_channels_and_webhooks.sql`:** Finalize `DB-047` (`channel_connections` with `UQ(channel, external_account_id)`), `DB-048` (`channel_credentials`), and `DB-049` (`webhook_events` with `UQ(provider, external_event_id)`). Enable RLS on `DB-047`, `DB-048`.

### F. Integration Tasks
- **Ready to Implement:** Meta Graph API v26.0 adapter code, raw-body HMAC validator, Dev Mode & WireMock/Nock contract test suite.
- **Requires Credentials:** `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, WhatsApp Embedded Signup Config ID.
- **Requires Provider Approval (`INTEGRATION-TRACKER.md`):** Meta Business Verification + App Review (`pages_messaging`, `instagram_manage_messages`, `HUMAN_AGENT`, `whatsapp_business_messaging`) before switching Meta App from Development Mode to Live.

### G. Testing Tasks
- **Unit (`TEST-014`):** Verify `X-Hub-Signature-256` passes on exact raw payload and fails when 1 byte or Unicode escape changes; normalize Messenger, IG, and WA webhook fixtures.
- **Integration (`TEST-015`):**
  - Tampered signature returns `403` and writes `security_events`.
  - Sending identical webhook payload 3x creates 1 `webhook_events` row and 1 `messages` row.
  - Sending free-form text 25h after last customer message rejected `422 PROVIDER_POLICY_REJECTED`; automated workflow attempting `HUMAN_AGENT` tag rejected.
  - Mocked Graph API `190` OAuth error transitions `channel_connections.status = 'EXPIRED'`.
- **Frontend & E2E:** Mocked OAuth connection flow + 24h countdown / template picker inside Inbox.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  modules/channels/{channels.module.ts, channels.controller.ts, channels.service.ts, messaging-policy.service.ts}
  modules/webhooks/{webhooks.module.ts, webhooks.controller.ts, webhooks.processor.ts}
  integrations/messaging/{messaging-provider.interface.ts, meta-messenger.adapter.ts, instagram.adapter.ts, whatsapp-cloud.adapter.ts}
apps/web/src/features/channels/{api/channels.api.ts, components/{channel-card.tsx, embedded-signup-btn.tsx, whatsapp-template-picker.tsx}}
```

### I. Acceptance Criteria
1. Never stores social passwords; credentials encrypted at rest and excluded from all API responses/logs.
2. Webhook HMAC signature verified against raw bytes; duplicates idempotently dropped; tenant resolved strictly from connected external account ID.
3. Policy window (`24h` / `HUMAN_AGENT` / WA templates) enforced pre-enqueue.
4. App Review blockers clearly surfaced in UI & docs without claiming unapproved channels are live.

### J. Definition of Done
- [ ] `DB-047`–`049` migrated & RLS verified.
- [ ] `API-041`–`046` implemented & Swagger documented.
- [ ] `MetaMessengerAdapter`, `InstagramAdapter`, `WhatsappCloudAdapter` verified against Meta Dev Mode / contract fixtures.
- [ ] `UI-015` & `UI-074` complete in all 5 UI states.
- [ ] `TEST-014`–`015` & negative signature/policy tests pass.

### K. Handoff to `PHASE-08`
- **Available:** Multi-channel ingestion pipeline (`InboxService.ingestNormalizedEvent()`), `MessagingProvider` registry.
- **Must Remain Stable:** `NormalizedWebhookEvent` schema & `channel_connections` resolution.
- **Next Prerequisites:** `PHASE-06` & `PHASE-07` inbox pipeline ready for Website Live Chat adapter.
