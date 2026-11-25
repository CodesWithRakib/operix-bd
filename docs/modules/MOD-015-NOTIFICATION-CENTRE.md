# MOD-015 (`M15`) — Notification Centre

**Execution Phase:** `PHASE-19` (Full multi-channel + quiet hours; In-App & Email invite base in `PHASE-03`/`04`) | **Requirements:** `REQ-085`–`REQ-090` | **Database Tables:** `DB-100`–`DB-103`

---

## 1. Module Purpose
Provides reliable, preference-aware, localized (`bn`/`en`) multi-channel notifications across In-App realtime alerts, Email, Web Push, and BTRC-compliant SMS / WhatsApp notifications with full delivery attempt tracking, deduplication, and PII-safe previews.

## 2. Business Objectives
- Ensure critical events (overdue COD callbacks, SLA breaches, failed courier bookings, invoices due, security alerts) reach the right actor promptly without notification fatigue.
- Never leak sensitive buyer phone numbers or financial figures inside insecure email subjects or lock-screen push previews.

## 3. Actors & Permissions
- **All Authenticated Users:** `PERM-091` (`notifications.read`, manage own preferences & quiet hours).
- **Platform Admin / Ops Manager:** `PERM-092` (`notifications.templates.manage`).

## 4. Functional Requirements
- `REQ-085`: Route application events across `IN_APP` (Socket.IO + feed), `EMAIL`, `WEB_PUSH`, `WHATSAPP`, and `SMS` channels.
- `REQ-086`: Honor per-user, per-category `notification_preferences` and `quiet_hours` (`quiet_hours_start`..`quiet_hours_end` in user/tenant timezone), bypassing quiet hours ONLY for `CRITICAL` P0 security/system alerts.
- `REQ-087`: Localized `bn` and `en` templates (`notification_templates`) with strict placeholder variable validation.
- `REQ-088`: Separate application enqueue state (`notifications`) from external provider delivery outcomes (`notification_deliveries`) using `dedup_key` uniqueness and DLQ handling.
- `REQ-089`: Strip customer phone numbers, full addresses, and sensitive content from email subject lines and Web Push previews (`"Order #OPX-102 requires attention"` rather than exposing buyer phone/address).
- `REQ-090`: Gate outbound Bangladesh SMS strictly behind BTRC A2P Masking Sender ID approval (`sms_enabled` feature flag) and recorded `consent_records`.

## 5. Detailed User Stories
- As an **Operations Executive**, I configure quiet hours (`23:00–08:00 BST`) for non-urgent email/push digests while continuing to see in-app urgent SLA badges during active shifts.
- As a **Platform Admin**, I inspect failed email deliveries in `notification_deliveries` and distinguish `"queued in BullMQ"` from `"bounced by mail provider"`.

## 6. Complete User Workflows
1. **Dispatch Pipeline:** Domain outbox triggers `NotificationDispatcher.dispatch({ eventKey, recipientUserId, tenantId, vars, dedupKey, severity })` -> inserts `notifications` (`ON CONFLICT (recipient_user_id, dedup_key) DO NOTHING`) -> emits `notifications.created` via Socket.IO room `user:{userId}:notifications` -> checks `notification_preferences` & quiet hours -> enqueues non-suppressed external deliveries (`notify.email`, `notify.sms`, `notify.whatsapp`, `notify.push`) -> worker updates `notification_deliveries` (`SENT` / `DELIVERED` / `FAILED`).

## 7. Frontend Pages & Components
- Global Notification Bell Popover in Staff/Portal Topbar + `UI-059` `/app/notifications` + `UI-072` `/portal/notifications` + Notification Preferences card in Settings (`UI-076`).

## 8. Backend Modules & Services
- `modules/notifications/`: `notifications.controller.ts`, `notifications.service.ts`, `template-renderer.service.ts`, `quiet-hours.service.ts`, `notifications.processor.ts`.
- `integrations/comms/`: `EmailProvider` (SES/Postmark/Resend + Mailpit local), `SmsProvider` (BTRC A2P Aggregator stubbed until registered), `WebPushProvider` (VAPID).

## 9. Database Entities & Relationships
- `DB-100` `notifications`, `DB-101` `notification_templates`, `DB-102` `notification_deliveries`, `DB-103` `notification_preferences`.

## 10. API Endpoints
`API-133`, `API-134`.

## 11. Request DTOs
- `UpdatePreferencesDto: { preferences: [{ category, inAppEnabled, emailEnabled, pushEnabled, quietHoursStart?, quietHoursEnd? }] }`

## 12. Response DTOs
- `NotificationDto: { id, category, title, body, actionUrl, readAt, createdAt }`
- `NotificationDeliveryDto: { channel, provider, status, errorMessage, sentAt }`

## 13. Validation Rules
- `quietHoursStart` & `quietHoursEnd` formatted `HH:MM`; template variables validated against required list before rendering.

## 14. Business Rules
- Notification provider failure MUST NEVER roll back or block core order, inbox, or invoice database transactions (`TEST-126`).
- SMS channel returns `422`/`SKIPPED` cleanly if `sms_enabled` flag is false or customer lacks `SMS_OPT_IN` consent.

## 15. State Transitions
- `notification_deliveries`: `QUEUED` -> `SENDING` -> `SENT` -> `DELIVERED` | `FAILED`.

## 16. Error & Edge Cases
- Duplicate event retry with same `dedup_key` -> suppressed cleanly without spamming user.
- Email bounce / invalid address -> logged in `notification_deliveries.error_message` without crashing worker.

## 17. Loading, Empty, Success & Failure UI States
- Bell badge unread counter; "All caught up!" empty popover; preference save toast.

## 18. Notifications & Events
- `notifications.created` emitted over Socket.IO `user:{userId}:notifications`.

## 19. Background Jobs
- `notifications` queue (`notify.email`, `notify.sms`, `notify.whatsapp`, `notify.push`) with 5 exponential retries -> `job_failures`.

## 20. Security & Tenant-Isolation Requirements
- User can read/mark read ONLY notifications where `recipient_user_id === currentUser.id`; PII stripped from push payloads and email subjects.

## 21. Audit Logging Requirements
- Audited: `notifications.prefs_updated`, `notifications.template_updated`.

## 22. Unit Tests
- `TEST-085` (Unit): `QuietHoursService` handles overnight wrap (`23:00–08:00 BST`) and critical P0 bypass cleanly.
- `TEST-086` (Unit): `TemplateRendererService` escapes HTML in emails and rejects PII fields in push/subject templates.

## 23. Integration Tests
- `TEST-087` (Integration): `dedup_key` constraint prevents duplicate notification rows on outbox replay.
- `TEST-088` (Integration): Email provider failure records `FAILED` in `notification_deliveries` while order transaction remains committed.

## 24. E2E Tests
- `TEST-089` (Frontend): Bell icon updates live via WebSocket and Mark All Read clears badge.
- `TEST-090` (E2E): Task assigned -> in-app bell + Mailpit localized email received without buyer phone PII in subject.

## 25. Acceptance Criteria
- Critical alerts never silently dropped; provider state distinct from enqueue state; quiet hours respected; sensitive PII omitted from previews.

## 26. Dependencies on Other Modules
- Consumed by virtually every module (`MOD-001`–`020`); depends on `MOD-018` (consent), `MOD-020` (feature flags).

## 27. External Integration Dependencies
- Email provider (`READY_TO_IMPLEMENT` with credentials); BTRC A2P SMS (`REQUIRES_PROVIDER_APPROVAL` + trade license/Sender ID); WhatsApp templates (`MOD-003`).

## 28. Definition of Done
- `DB-100`–`103` migrated, `QuietHours` & `TemplateRenderer` tested, Mailpit local E2E + `UI-059`/`072` done, `TEST-085`–`090` passing.
