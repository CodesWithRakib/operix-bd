# PHASE-19 — Notification Centre & Realtime Optimization

### A. Phase Overview
- **Objective:** Implement complete `MOD-015` (Notification Centre: localized `bn`/`en` templates, user quiet hours, In-App/Email/Web Push/WhatsApp/BTRC-gated SMS routing, delivery telemetry, PII-safe previews) and harden the Socket.IO realtime gateway with `@socket.io/redis-adapter`, reconnect incremental catch-up sync, and load-safe room authorization.
- **Business Value:** Delivers timely operational alerts across all surfaces without notification spam, PII leaks in email subjects, or dropped Socket.IO events across multi-instance API deployments.
- **Scope:** `DB-100`–`DB-103`; `API-133`–`API-134`; `UI-059` notifications/preferences, `UI-072`, `UI-076`; `apps/api/src/realtime` Redis adapter.
- **Dependencies:** `PHASE-06`, `PHASE-15`, `PHASE-17`, `PHASE-18`.
- **Expected Deliverables:** Full multi-channel Notification Centre, BTRC-gated SMS adapter, quiet hours engine, horizontal Socket.IO `@socket.io/redis-adapter`, and automatic offline reconnect sync.
- **Estimated Complexity:** Medium-High.
- **External Blockers:** Production Email DNS (`SPF`/`DKIM`/`DMARC`) (`REQUIRES_CREDENTIALS`); BTRC A2P SMS Masking Sender ID registration (`REQUIRES_PROVIDER_APPROVAL` — remains behind `sms_enabled = false` feature flag until verified).

### B. Exact Implementation Scope
- **Must Be Implemented:** `notifications`, `notification_templates` (`bn`/`en`), `notification_deliveries`, `notification_preferences`, `QuietHoursService` (`23:00–08:00` rollover + P0 critical bypass), `TemplateRendererService` (HTML escaping + PII preview blocker), Email adapter (SES/Postmark/Resend + Mailpit dev), Web Push (VAPID), WhatsApp template dispatch hook, BTRC A2P SMS adapter behind `sms_enabled` feature flag & `consent_records` check, `@socket.io/redis-adapter` pub/sub across multiple API instances, and frontend reconnect incremental catch-up sync (`updatedAfter`).
- **Must NOT Be Implemented:** Sending unconsented promotional SMS or enabling BTRC SMS without registered Masking Sender ID.
- **Reuses:** `OutboxService`, `FeatureFlagsService`, `ConsentRecords`, `RealtimeGateway`, `JobFailures` DLQ.
- **Later Phases Depending on This Phase:** `PHASE-20` (Load testing WebSocket concurrency), `PHASE-22` (Multi-instance production API deployment).

### C. Backend Tasks
1. Implement `NotificationsModule`:
   - `NotificationsService.dispatch()`: inserts `notifications` idempotently via `UQ(recipient_user_id, dedup_key)`, emits `notifications.created` via Socket.IO, evaluates `QuietHoursService` + `notification_preferences`, enqueues external channel jobs (`notify.email`, `notify.push`, `notify.whatsapp`, `notify.sms`).
   - `TemplateRendererService`: enforces strict Handlebars/mustache HTML escaping and validates templates contain zero buyer phone/address/amount fields in `subject` or `push_preview`.
   - `NotificationsProcessor`: executes provider send, records `notification_deliveries` (`SENT` / `FAILED`), never blocks or rolls back upstream domain transactions (`TEST-126`).
   - `BtrcSmsAdapter`: verifies `featureFlags.isEnabled('sms_enabled')` AND recipient `consent_records(SMS_OPT_IN)` before calling configured BD aggregator; otherwise logs `SKIPPED` cleanly.
2. Upgrade `RealtimeGateway`: attach `@socket.io/redis-adapter` using dedicated `pubClient` and `subClient` Redis connections; enforce ping/pong heartbeat (`pingInterval: 25000`, `pingTimeout: 20000`) and strict JWT/room auth re-check on reconnect.

### D. Frontend Tasks
1. Complete Topbar Notification Bell Popover (live badge increment via Socket.IO `notifications.created`, Mark Read, Mark All Read) + `UI-059` `/app/notifications` & `UI-072` `/portal/notifications`.
2. Build Notification Preferences & Quiet Hours panel inside Staff Settings & Portal Settings (`UI-076`) plus optional browser Web Push opt-in prompt.
3. Implement `useRealtimeReconnectSync()` hook across Inbox & Operations views: upon Socket.IO `connect` after disconnect, fetches incremental delta (`GET /conversations?updatedAfter=...` & `GET /notifications`) so missed offline events backfill seamlessly.

### E. Database Tasks
1. **Migration `0019_notifications.sql`:** Create `DB-100`–`DB-103` with dual-scope RLS on `notifications` & `notification_deliveries`, `UQ_PARTIAL(recipient_user_id, dedup_key)`.
2. Seed bilingual (`bn` & `en`) `notification_templates` for all core events (`invite`, `order_created`, `cod_callback_due`, `sla_warning`, `invoice_issued`, `export_ready`, `ticket_reply`, `security_alert`).

### F. Integration Tasks
- **Ready to Implement:** Mailpit (local), SES/Postmark/Resend (with credentials), Web Push VAPID, Socket.IO Redis adapter.
- **Requires Provider Approval:** BTRC A2P SMS Aggregator + Masking Sender ID registration (`sms_enabled = false` until approved).

### G. Testing Tasks
- **Unit (`TEST-085`, `086`):** `QuietHoursService` midnight span & P0 bypass; `TemplateRendererService` HTML escape & PII subject guard.
- **Integration (`TEST-087`, `088`, `TEST-126`):**
  - `dedup_key` blocks duplicate notification spam on retry.
  - Mail provider SMTP crash logs `notification_deliveries.status = 'FAILED'` while upstream order commit succeeds cleanly.
  - **Multi-Instance Socket.IO Test:** API Instance #1 emits `inbox.message.received` -> client connected to API Instance #2 receives event via Redis adapter within `< 500 ms`!
- **Frontend & E2E (`TEST-089`, `090`):** Disconnect network -> send message -> reconnect -> incremental sync restores missing message & bell alert cleanly.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  modules/notifications/{notifications.module.ts, notifications.controller.ts, notifications.service.ts, quiet-hours.service.ts, template-renderer.service.ts, notifications.processor.ts}
  integrations/comms/{email.adapter.ts, btrc-sms.adapter.ts, web-push.adapter.ts}
  realtime/redis-io.adapter.ts
apps/web/src/features/notifications/{api/*, components/*, hooks/use-realtime-sync.ts}
```

### I. Acceptance Criteria
1. Critical notifications never silently dropped; provider errors isolated from domain writes.
2. Quiet hours and localized templates verified in `bn` & `en`.
3. Multi-instance Socket.IO broadcast via Redis adapter & offline reconnect sync verified.

### J. Definition of Done
- [ ] `DB-100`–`103` migrated & templates seeded.
- [ ] `API-133`–`134` implemented & Swagger documented.
- [ ] `@socket.io/redis-adapter` verified across 2 API processes.
- [ ] `UI-059`, `UI-072`, `UI-076` complete (`bn`/`en`, all 5 UI states).
- [ ] `TEST-085`–`090`, `TEST-126` passing.

### K. Handoff to `PHASE-20`
- **Available:** Complete functional scope across all 20 modules (`MOD-001`–`MOD-020`)!
- **Must Remain Stable:** All contracts, DB schema, Socket.IO & BullMQ topologies.
- **Next Prerequisites:** Security hardening, privacy compliance (`data_requests`), query tuning, and load testing (`PHASE-20`).
