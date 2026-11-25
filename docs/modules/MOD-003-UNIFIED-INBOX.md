# MOD-003 (`M03`) — Unified Inbox & Omnichannel Messaging

**Execution Phase:** `PHASE-05` (Customers), `PHASE-06` (Inbox Core), `PHASE-07` (Channel Adapters), `PHASE-08` (Website Widget) | **Requirements:** `REQ-013`–`REQ-018` | **Database Tables:** `DB-047`–`DB-060`

---

## 1. Module Purpose
Provides one real-time three-panel workspace for handling customer inquiries across **Facebook Messenger**, **Instagram Messaging**, **WhatsApp Business Cloud API**, and **Operix Website Live Chat**, backed by verified official webhooks, encrypted customer CRM profiles, internal collaboration notes, and strict delivery-state tracking.

## 2. Business Objectives
- Eliminate tab-switching across Seller FB/IG/WhatsApp apps while protecting seller credentials (zero social password sharing).
- Lower First Response Time (FRT) and enable one-click conversation-to-order conversion.

## 3. Actors & Permissions
- `OPERATIONS_EXECUTIVE` (`ASSIGNED`), `TEAM_LEAD` (`TEAM`), `OPERATIONS_MANAGER` (`TENANT`), `PLATFORM_OWNER`/`ADMIN`: `PERM-030`–`PERM-041` (`customers.*`, `inbox.*`), `PERM-028`–`PERM-029` (`channels.*`).
- `QA_REVIEWER`: `PERM-035`, `PERM-039`, `PERM-030` (read-only).
- `CLIENT_OWNER` / `CLIENT_MANAGER`: `PERM-028`–`029` (connect own channels), `PERM-035` (read conversations if `portal_show_conversations = true`, **NEVER** `PERM-039` internal notes).

## 4. Functional Requirements
- `REQ-013`: 3-panel Unified Inbox with filters (`channel`, `status`, `priority`, `assignee`, `unread`, `date`), assignment, tags, and saved replies (`bn`/`en`).
- `REQ-014`: Signature-verified (`X-Hub-Signature-256`), deduplicated webhook ingestion resolving tenant solely from `channel_connections.external_account_id`.
- `REQ-015`: Persist outbound messages in `QUEUED` state before BullMQ dispatch and render real provider states (`QUEUED`, `SENDING`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `UNKNOWN`).
- `REQ-016`: Enforce provider rules before send: Meta 24h window, `HUMAN_AGENT` tag (manual human reply <= 7 days, requires App Review), WhatsApp template messages outside 24h.
- `REQ-017`: Strictly isolate `internal_notes` from customer channels and Client Portal responses.
- `REQ-018`: Embeddable Website Live Chat (`apps/widget`) with public `widgetKey`, origin allowlist, ephemeral visitor JWT, and spam throttling.

## 5. Detailed User Stories
- As a **Client Owner**, I connect my Facebook Page and WhatsApp number via official Meta OAuth / Embedded Signup without giving Operix my Facebook password.
- As an **Operations Executive**, when a customer messages on Instagram, I see their thread immediately via WebSocket, view their prior orders and masked phone, write an internal note for my Team Lead, or click "Create Order" pre-filled with their conversation.

## 6. Complete User Workflows
1. **Inbound Webhook -> Inbox (`API-046`):** Provider POSTs webhook -> raw `Buffer` captured -> `X-Hub-Signature-256` validated via `crypto.timingSafeEqual` -> row inserted into `webhook_events` (`ON CONFLICT (provider, external_event_id) DO NOTHING`) -> `200 OK` returned <1s -> `webhook-ingestion` worker looks up `channel_connections` -> resolves/creates `customer` + `customer_identities` + `conversation` -> inserts `messages` (`INBOUND`) -> computes SLA start -> emits `inbox.message.received` over Socket.IO room `tenant:{tenantId}:inbox`.
2. **Outbound Message Send (`API-063`):** Agent submits reply (`Idempotency-Key`) -> backend verifies `channel_connection.status === 'ACTIVE'` -> checks `last_customer_message_at`: if `> 24h`, rejects unless `useHumanAgentTag=true` (Messenger/IG manual reply `< 7d` & permission approved) OR `type === 'TEMPLATE'` (WhatsApp) -> persists `messages` (`QUEUED`) + `outbox_events` (`message-outbound`) -> returns `201 { deliveryStatus: 'QUEUED' }` -> worker dispatches to `MessagingProvider.sendMessage()` -> updates `SENT` with `external_message_id` or `FAILED` (`provider_error_code`) or `UNKNOWN` -> broadcasts `inbox.message.status_changed`.
3. **Attachment Upload (`API-064`):** UI calls presign -> uploads file directly to private R2 key -> backend verifies magic bytes (`file-type`) before accepting message attachment.

## 7. Frontend Pages & Components
- `UI-020`–`023` `/app/inbox/{all,assigned,unassigned,[conversationId]}` (`InboxShell`, `ConversationQueueList`, `MessageTimeline`, `ComposerWithNotesToggle`, `SavedRepliesPopover`, `Window24hCountdown`, `AiSuggestBar`, `CustomerOrderContextRail`)
- `UI-024`–`025` `/app/operations/customers` & `[id]` (`CustomerMergeModal`)
- `UI-015` `/app/clients/[id]/channels` & `UI-074` `/portal/settings/channels` (`ChannelConnectCard`, `WidgetCustomizerForm`)
- `WIDGET-001` (`apps/widget` shadow-DOM launcher & chat view)

## 8. Backend Modules & Services
- `modules/channels/`, `modules/webhooks/`, `modules/customers/` (AES-256-GCM encryption + `phone_search_hash`), `modules/inbox/` (`conversations.service.ts`, `messages.service.ts`, `messaging-policy.service.ts`), `modules/widget-gateway/`, `integrations/messaging/` (`MetaMessengerAdapter`, `InstagramAdapter`, `WhatsappCloudAdapter`, `WidgetAdapter`).

## 9. Database Entities & Relationships
- `DB-047` `channel_connections`, `DB-048` `channel_credentials`, `DB-049` `webhook_events`, `DB-050` `chat_widget_configs`, `DB-051` `chat_widget_visitors`, `DB-052` `customers`, `DB-053` `customer_identities`, `DB-054` `conversations`, `DB-055` `conversation_assignments`, `DB-056` `conversation_tags`, `DB-057` `messages`, `DB-058` `message_attachments`, `DB-059` `internal_notes`, `DB-060` `saved_replies`.

## 10. API Endpoints
`API-041`–`API-068`.

## 11. Request DTOs
- `SendMessageDto`: `{ type: 'TEXT'|'IMAGE'|'VIDEO'|'AUDIO'|'FILE'|'TEMPLATE'|'ORDER_SUMMARY', text?: string(1..4000), attachmentKeys?: string[], templateName?: string, templateVars?: Record<string,string>, replyToMessageId?: uuid, useHumanAgentTag?: boolean }`
- `CreateInternalNoteDto`: `{ body: string(1..4000) }`
- `MergeCustomerDto`: `{ sourceCustomerId: uuid }`

## 12. Response DTOs
- `ConversationDetailDto`: `{ id, channel, status, priority, assignedUserId, customer: CustomerMaskedDto, windowExpiresAt, humanAgentEligibleUntil, unreadCount, tags[] }`
- `MessageDto`: `{ id, direction, senderType, messageType, body, deliveryStatus, providerErrorMessage, attachments[], createdAt }`

## 13. Validation Rules
- `attachmentKeys` restricted to tenant prefix `tenants/{tenantId}/inbox/...`; max 5 files, max 15 MB per file (`jpg,png,webp,pdf,mp3,mp4`).
- Reject empty message if neither `text` nor `attachmentKeys` nor `templateName` provided.

## 14. Business Rules
- One external account (`(channel, external_account_id)`) maps uniquely to ONE tenant across the entire platform (`UQ` constraint) so webhooks never misroute across clients.
- Provider timeout never sets `SENT`; sets `UNKNOWN` and runs delivery reconciliation/manual retry option.
- Internal notes NEVER appear in `GET /conversations/:id/messages` and `/notes` returns `403` to client users.

## 15. State Transitions
- **Conversation:** `OPEN` <-> `PENDING` -> `RESOLVED` -> `ARCHIVED`; `RESOLVED`/`ARCHIVED` -> `OPEN` (via reopen or new customer message); any -> `SPAM` -> `OPEN`.
- **Message Delivery:** `QUEUED` -> `SENDING` -> `SENT` -> `DELIVERED` -> `READ`; `SENDING` -> `FAILED` | `UNKNOWN`; `FAILED`/`UNKNOWN` -> `QUEUED` (manual retry).

## 16. Error & Edge Cases
- Expired/revoked Meta token (`error.code = 190`) -> transitions `channel_connection` to `EXPIRED`, stops retries, notifies Client Owner + Platform Admin.
- Sending text after 24h Meta window without `HUMAN_AGENT` or WA template -> rejected pre-enqueue (`422 PROVIDER_POLICY_REJECTED`) with clear Bangla/English guidance.
- Duplicate webhook payload delivered 3x -> processed once (`webhook_events` unique key).

## 17. Loading, Empty, Success & Failure UI States
- Three-panel skeleton loaders; "No conversations in this queue" empty state; inline red retry pill under `FAILED` messages showing exact provider reason; purple warning under `UNKNOWN`; yellow banner for `Internal Note` mode so agents never accidentally type private notes in customer mode.

## 18. Notifications & Events
- Socket.IO: `inbox.message.received`, `inbox.message.status_changed`, `inbox.conversation.assigned`, `inbox.conversation.updated`.

## 19. Background Jobs
- `webhook-ingestion` (`webhook.process`), `message-outbound` (`message.send`), `message-sync` (`channel.token_check`).

## 20. Security & Tenant-Isolation Requirements
- Raw-body HMAC verification; customer PII encrypted with AES-256-GCM + masked unless `PERM-031`; Socket.IO room authorization checks `staff_client_assignments` and `ASSIGNED` scope; widget CORS checks `allowed_origins`.

## 21. Audit Logging Requirements
- Audited: `channels.connected`, `channels.disconnected`, `customers.pii_viewed`, `customers.merged`, `inbox.assigned`, `inbox.resolved`, `inbox.note_created`.

## 22. Unit Tests
- `TEST-013` (Unit): Messaging policy evaluator enforces 24h window, 7-day `HUMAN_AGENT` block for automated senders, and WhatsApp template checks.
- `TEST-014` (Unit): Meta webhook raw-body `X-Hub-Signature-256` verification & event normalization across Messenger/IG/WA.

## 23. Integration Tests
- `TEST-015` (Integration): Duplicate webhook replay inserts only 1 `messages` row and emits 1 Socket.IO event.
- `TEST-016` (Integration): Client user calling `GET /conversations/:id/notes` receives `403` and cross-tenant `conversationId` returns `404`/`403`.

## 24. E2E Tests
- `TEST-017` (Frontend): Switching Composer between Reply and Internal Note mode renders distinct UI warning and updates delivery tick (`QUEUED` -> `SENT`).
- `TEST-018` (E2E): Website chat widget visitor sends message -> appears in Staff Inbox -> agent replies -> visitor receives message in realtime.

## 25. Acceptance Criteria
- Signed & deduplicated webhooks; outbound queued before send; distinct delivery UI states; 24h/template policies enforced; internal notes never leaked; timeout never shown as sent.

## 26. Dependencies on Other Modules
- `MOD-002` (subscription entitlements/usage), `MOD-004` (create order from chat), `MOD-010` (SLA FRT/RT clocks), `MOD-016` (AI reply suggestion), `MOD-017` (KB search), `MOD-018` (PII encryption & R2 storage).

## 27. External Integration Dependencies
- Meta App Review (`pages_messaging`, `instagram_manage_messages`, `HUMAN_AGENT`), WhatsApp Embedded Signup & templates, Cloudflare R2.

## 28. Definition of Done
- `DB-047`–`060` migrated with RLS, all 4 channel adapters + widget implemented with sandbox/mock test suites, `UI-020`–`025` & `WIDGET-001` complete, `TEST-013`–`018` passing.
