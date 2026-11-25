# PHASE-08 — Website Live Chat (`apps/widget`)

### A. Phase Overview
- **Objective:** Build the Operix-owned embeddable Website Live Chat widget (`apps/widget`), public handshake & visitor session API (`API-047`–`API-050`), origin allowlist enforcement, visitor consent storage, rate-limited `/widget` Socket.IO namespace + HTTP fallback, and tenant widget customizer UI (`MOD-003` channel #4).
- **Business Value:** Gives sellers an immediately usable live chat channel on day 1 with **zero external App Review dependency**, feeding directly into the same Unified Inbox.
- **Scope:** `DB-050`, `DB-051`; `API-047`–`API-050`; `apps/widget`; `UI-074` widget customizer tab.
- **Dependencies:** `PHASE-06`, `PHASE-07`.
- **Expected Deliverables:** Standalone `<script src=".../widget.js" data-widget-key="...">` bundle (`< 35 KB` gzipped), shadow-DOM isolated UI, visitor JWT auth, Origin CORS check, and full Inbox two-way E2E.
- **Estimated Complexity:** Medium.
- **External Blockers:** None (100% Operix-owned).

### B. Exact Implementation Scope
- **Must Be Implemented:** `chat_widget_configs` & `chat_widget_visitors` tables, public config/session/message endpoints (`API-047`–`049`), tenant customizer (`API-050`), standalone `apps/widget` Vite/esbuild bundle using Shadow DOM (zero CSS leakage onto host seller site), visitor consent banner, visitor Socket.IO `/widget` namespace, Redis spam throttle (`60 req/min`), and `WidgetAdapter` implementing `MessagingProvider`.
- **Must NOT Be Implemented:** Co-browsing, voice/video calls inside widget, unauthorized tracking without consent.
- **Reuses:** `InboxService.ingestNormalizedEvent()`, `CustomersService`, `RealtimeGateway`, `StorageService`.
- **Later Phases Depending on This Phase:** `PHASE-12` (AI FAQ suggestions), `PHASE-14` (Inbox SLA), `PHASE-22` (CDN hosting for `widget.js`).

### C. Backend Tasks
1. Implement `WidgetGatewayModule` (`modules/widget-gateway/`):
   - `GET /widget/config`: validates `widgetKey`, checks `Origin` header matches `chat_widget_configs.allowed_origins` (rejects unknown domains `403`), returns brand color & localized welcome text (no secrets!).
   - `POST /widget/session`: validates `consentGiven === true`, creates/resumes `chat_widget_visitors`, issues scoped Visitor JWT (`sub: visitorId, tenantId, conversationId?, role: 'WIDGET_VISITOR'`).
   - `POST /widget/messages`: verifies Visitor JWT, enforces Redis rate limit (`20 msg / min`), injects normalized inbound event into `InboxService` (creating `conversation` & `customer` on first message), emits `inbox.message.received` to staff.
2. Implement `WidgetAdapter` (`integrations/messaging/widget.adapter.ts`) sending agent replies back to Socket.IO room `widget:{tenantId}:{conversationId}` and updating `messages.delivery_status = 'SENT'`.
3. Implement `PUT /portal/widget-config` (`API-050`) validating HTTPS URLs in `allowed_origins` and toggling `is_enabled`.

### D. Frontend Tasks
1. Build `apps/widget/` (standalone Preact/vanilla TS compiled to `dist/widget.iife.js`):
   - Mounts inside closed/open Shadow DOM container so seller's Bootstrap/Tailwind styles never break widget layout.
   - Displays consent notice + optional Name/Phone input + Bangla/English toggle + live message bubbles + optimistic pending indicator (`Sending...` -> `Sent`).
   - Accessible keyboard launcher (`Tab`, `Escape` closes popover, `aria-label` on trigger).
2. Add Website Chat Configurator panel inside `UI-074` (`/portal/settings/channels`) & `UI-015` showing copy-paste `<script>` snippet, origin allowlist editor, color picker, and welcome message inputs (`bn`/`en`).

### E. Database Tasks
1. **Migration `0008_website_widget.sql`:** Create `DB-050` (`chat_widget_configs`) and `DB-051` (`chat_widget_visitors`) with RLS enabled & forced, `UQ(widget_key)`, `UQ(tenant_id, visitor_token_id)`.

### F. Integration Tasks
- **Ready to Implement:** Self-hosted `apps/widget` served via CDN / Vercel public static asset.

### G. Testing Tasks
- **Unit:** Origin wildcard/exact matcher (`https://shop.example.com` allowed; `https://evil.com` rejected); widget key generator.
- **Integration:**
  - `POST /widget/session` from disallowed `Origin` returns `403`.
  - Visitor JWT from Tenant A attempting to read/post into Tenant B conversation returns `403`.
  - Rate limit triggers `429 RATE_LIMITED` after exceeding 20 messages/minute.
- **Frontend & E2E (`TEST-018`):** Load test HTML page embedding `widget.js` -> visitor accepts consent & sends Bangla inquiry -> executive sees message in `/app/inbox` -> executive replies -> visitor sees reply live in widget.

### H. File-Level Implementation Guidance
```text
apps/widget/
  package.json, vite.config.ts
  src/{index.ts, shadow-host.tsx, chat-window.tsx, transport.ts, styles.css}
apps/api/src/modules/widget-gateway/{widget-gateway.module.ts, widget.controller.ts, widget-auth.guard.ts}
apps/api/src/integrations/messaging/widget.adapter.ts
```

### I. Acceptance Criteria
1. Embeddable script contains zero internal API secrets and loads cleanly inside Shadow DOM.
2. Allowed-origin enforcement, visitor consent, and spam rate limits verified by integration tests.
3. Full visitor <-> executive bidirectional chat E2E passes.

### J. Definition of Done
- [ ] `DB-050`–`051` migrated with RLS.
- [ ] `API-047`–`050` implemented & Swagger documented.
- [ ] `apps/widget` builds minified bundle `< 35 KB` gzipped.
- [ ] Customizer UI + copy-paste embed snippet complete.
- [ ] `TEST-018` & rate-limit/CORS security tests green.

### K. Handoff to `PHASE-09`
- **Available:** All 4 messaging channels (`Messenger`, `Instagram`, `WhatsApp`, `Website Chat`) unified inside Inbox.
- **Must Remain Stable:** `conversations.id` & `customers.id` schemas for Inbox-to-Order creation.
- **Next Prerequisites:** Active inbox conversations & customers ready to attach orders (`PHASE-09`).
