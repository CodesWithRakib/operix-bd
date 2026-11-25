# PHASE-06 — Unified Inbox & Conversation Management

### A. Phase Overview
- **Objective:** Build the core Unified Inbox (`MOD-003`), conversation & cursor-paginated message lifecycle, agent assignment queues, tags, saved replies, private `internal_notes`, R2 presigned media upload with magic-byte verification, outbound BullMQ dispatch contract, and Socket.IO realtime gateway (`/realtime`).
- **Business Value:** Creates the central multi-channel support cockpit where executives process inquiries cleanly with real delivery states and zero internal-note leakage.
- **Scope:** `DB-054`–`DB-060` (plus `DB-047` base FK); `API-056`–`API-067`; `UI-020`–`UI-023`; `apps/api/src/realtime`, `core/storage/`.
- **Dependencies:** `PHASE-05`.
- **Expected Deliverables:** Working 3-panel Unified Inbox with Socket.IO live updates, saved replies, private internal notes, R2 file uploads, and `QUEUED -> SENT` outbound worker contract (tested with local loopback channel adapter prior to `PHASE-07` external adapters).
- **Estimated Complexity:** High.
- **External Blockers:** None (Meta/WhatsApp external providers plug cleanly into `PHASE-07`; Cloudflare R2 uses MinIO locally).

### B. Exact Implementation Scope
- **Must Be Implemented:** Conversations CRUD & filtering (`all`, `assigned`, `unassigned`), assignment & team queues, cursor-paginated message timeline, `internal_notes` strictly blocked (`403`) for client users, `saved_replies`, `StorageService` (S3 v3 SDK + `file-type` magic-byte inspection + 15-min signed GET URLs), `MessagingProvider` interface contract, `message-outbound` BullMQ queue, Socket.IO gateway with room auth (`tenant:{id}:inbox`, `tenant:{id}:conversation:{id}`), and 3-panel Inbox UI.
- **Must NOT Be Implemented:** External Meta/Instagram/WhatsApp OAuth or Graph API HTTP calls (`PHASE-07`), Website Live Chat JS widget (`PHASE-08`), AI reply generation (`PHASE-12`).
- **Reuses:** `CustomersService`, `TenantDbService`, `OutboxService`, `AuditService`, `UsageMeteringService`.
- **Later Phases Depending on This Phase:** `PHASE-07` (Channel Adapters), `PHASE-08` (Widget), `PHASE-09` (Create Order from Inbox), `PHASE-12` (AI & KB in Inbox), `PHASE-14` (QA/SLA), `PHASE-19` (Realtime scaling).

### C. Backend Tasks
1. Implement `StorageService` (`core/storage/`): issues presigned PUT URLs under `tenants/{tenantId}/inbox/{uuid}` (`<= 15 MB`), validates `file-type` magic bytes post-upload before attaching to `message_attachments`, issues 15-min signed GET URLs.
2. Implement `RealtimeGateway` (`apps/api/src/realtime/`): authenticates Socket.IO connections via JWT/cookie/WS ticket (`API-013`), verifies tenant membership + `ASSIGNED` scope before joining rooms, broadcasts `inbox.message.received`, `inbox.message.status_changed`, `inbox.conversation.assigned`.
3. Implement `InboxModule`:
   - `ConversationsService`: filters by `channel`, `status`, `priority`, `assignedUserId`, `unreadOnly`, `search`; tracks `first_response_at` on first outbound `AGENT` reply; validates assignment target has active `staff_client_assignments` or tenant membership.
   - `MessagesService`: validates `MessagingPolicyService` (24h window / template policy hook), persists `messages` (`QUEUED`) + `outbox_events` (`message-outbound`), emits `inbox.message.status_changed` as `apps/worker` updates `SENDING -> SENT / FAILED / UNKNOWN`.
   - `InternalNotesService`: rejects any `CLIENT_*` actor (`403`) and stores separately from `messages`.
   - `SavedRepliesService`: tenant-scoped Bangla/English quick replies (`/shortcut`).

### D. Frontend Tasks
1. Build `UI-020`–`UI-023` (`/app/inbox/all`, `/assigned`, `/unassigned`, `/app/inbox/[conversationId]`):
   - Left Rail: Conversation list with channel icons, unread pills, SLA age indicator, filters (`channel`, `status`, `priority`, `unread`, search).
   - Center Pane: Infinite upward cursor-scrolling timeline, distinct delivery icons (`QUEUED` clock, `SENT` single check, `DELIVERED` double check, `READ` teal check, `FAILED` red error + retry button, `UNKNOWN` purple reconcile banner), yellow-tinted `Internal Note` composer tab with clear `"Not visible to customer"` warning, Saved Replies `/shortcut` picker, R2 attachment dropzone.
   - Right Rail: Customer masked/unmasked summary, prior orders placeholder slot (wired in `PHASE-09`), tags editor, quick assignee picker.
2. Responsive adaptation: collapses cleanly into tabbed views `< 1024px`.

### E. Database Tasks
1. **Migration `0006_inbox_core.sql`:** Create `DB-054`–`DB-060` (`conversations`, `conversation_assignments`, `conversation_tags`, `messages`, `message_attachments`, `internal_notes`, `saved_replies`) + `DB-047` (`channel_connections` stub needed for FK).
2. Create indexes: `(tenant_id, status, last_message_at DESC)`, `(tenant_id, assigned_user_id, status)`, `(tenant_id, conversation_id, created_at)`, and partial unique index on `messages(tenant_id, conversation_id, external_message_id) WHERE external_message_id IS NOT NULL`.
3. Enable & force PostgreSQL RLS on all 7 tables.

### F. Integration Tasks
- **Ready to Implement:** Local MinIO S3 storage (`core/storage/`), Socket.IO gateway.
- **Stub/Adapter Contract Only:** `MessagingProvider` interface prepared for `PHASE-07` Meta/WA adapters and `PHASE-08` Widget adapter.

### G. Testing Tasks
- **Unit (`TEST-013`, `TEST-123`):** Cursor pagination encoding/decoding; file allowlist + magic-byte rejection of spoofed `.png` containing HTML.
- **Integration (`TEST-016`):**
  - Client role calling `GET /conversations/:id/notes` receives `403`.
  - Cross-tenant Socket.IO room join `tenant:{tenantB}:inbox` rejected.
  - `ASSIGNED`-scoped Ops Exec cannot assign or message unassigned Tenant B conversation.
  - Outbound message returns `QUEUED` synchronously and updates to `SENT` via worker + Socket.IO.
- **Frontend & E2E (`TEST-017`):** Toggle Reply vs Internal Note composer, insert Saved Reply, upload attachment, verify delivery badge update.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  core/storage/{storage.module.ts, storage.service.ts, magic-bytes.validator.ts}
  realtime/{realtime.module.ts, realtime.gateway.ts, socket-auth.service.ts}
  modules/inbox/{inbox.module.ts, conversations.controller.ts, conversations.service.ts, messages.service.ts, internal-notes.service.ts, saved-replies.service.ts, message-outbound.processor.ts}
apps/web/src/features/inbox/{api/inbox.api.ts, components/{inbox-shell.tsx, conversation-list.tsx, message-timeline.tsx, composer.tsx, customer-rail.tsx}}
```

### I. Acceptance Criteria
1. Outbound messages persist `QUEUED` before BullMQ dispatch and visually distinguish `QUEUED`/`SENT`/`DELIVERED`/`FAILED`/`UNKNOWN`.
2. Internal notes isolated from `messages` and rejected for client roles (`403`).
3. Realtime message propagation occurs in `< 3 seconds` (`01-PRD` §8).

### J. Definition of Done
- [ ] `DB-054`–`060` migrated with RLS & cursor indexes.
- [ ] `API-056`–`067` implemented & documented in Swagger.
- [ ] Socket.IO gateway & R2 magic-byte storage verified.
- [ ] `UI-020`–`023` responsive & localized (`bn`/`en`) in all 5 states.
- [ ] Security & integration tests passing (`TEST-016`, `TEST-017`, `TEST-123`).

### K. Handoff to `PHASE-07`
- **Available:** `MessagingProvider` interface, `InboxService.ingestNormalizedEvent()`, `message-outbound` queue, Socket.IO broadcasts.
- **Must Remain Stable:** `NormalizedWebhookEvent` schema and `delivery_status` state machine.
- **Next Prerequisites:** Meta Developer App credentials & sandbox test accounts for `PHASE-07`.
