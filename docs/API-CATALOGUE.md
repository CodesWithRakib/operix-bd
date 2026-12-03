# Complete API Endpoint Catalogue (`API-001` – `API-154`)

**Base Prefix:** `/api/v1`  
**Standards & Envelopes:** [API-STANDARDS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/API-STANDARDS.md)  
**Permission Keys:** [05-PERMISSIONS-RBAC.md](file:///C:/Sofof_tech_2026/operix-bd/docs/05-PERMISSIONS-RBAC.md)

> **Conventions Legend:**  
> - **Tenant Context:** `NONE` (Auth/Public), `PLATFORM` (Platform role without tenant or global), `TENANT` (requires `X-Tenant-Id` + membership/staff assignment), `WEBHOOK` (resolved from verified external account).  
> - **Pagination:** `OFFSET` (`page`, `limit`, `sortBy`, `sortOrder`), `CURSOR` (`cursor`, `limit`), or `-`.  
> - **Idem:** `YES` requires `Idempotency-Key` header; `NATURAL` uses natural unique constraint (`provider + eventId`).

---

## 1. Authentication & Sessions (`API-001` – `API-012`, `MOD-018`)

| ID | Method & Path | Auth / Perm | Tenant | Request DTO Summary | Validation / Rules | Success (`200`/`201`) | Errors | Rate / Audit |
|---|---|---|---|---|---|---|---|---|
| `API-001` | `POST /auth/login` | Public | `NONE` | `{ email, password }` | Email valid, password non-empty | `{ user, mfaRequired, mfaToken? }` + HttpOnly cookies | `401`, `422`, `429` | `AUTH_SENSITIVE` / `auth.login` |
| `API-002` | `POST /auth/mfa/verify` | MFA Token | `NONE` | `{ mfaToken, code }` | 6-digit TOTP or backup code | `{ user }` + sets full session cookies | `401`, `403`, `429` | `AUTH_SENSITIVE` / `auth.mfa_verified` |
| `API-003` | `POST /auth/refresh` | Refresh Cookie | `NONE` | Cookie `operix_refresh` | Single-use rotation; reuse revokes entire `family_id` | `{ refreshed: true }` + rotated cookies | `401` | `AUTH_SENSITIVE` / `auth.token_reuse` |
| `API-004` | `POST /auth/logout` | Auth | `NONE` | - | Revokes current `session_id` + clears cookies | `{ loggedOut: true }` | `401` | `STANDARD` / `auth.logout` |
| `API-005` | `POST /auth/password/forgot` | Public | `NONE` | `{ email }` | Always returns `200` to prevent account enumeration | `{ accepted: true }` | `422`, `429` | `AUTH_SENSITIVE` / `auth.password_reset_requested` |
| `API-006` | `POST /auth/password/reset` | Public | `NONE` | `{ token, newPassword }` | Password >= 12 chars; single-use token; revokes all sessions | `{ reset: true }` | `400`, `422` | `AUTH_SENSITIVE` / `auth.password_reset` |
| `API-007` | `POST /auth/invitations/accept` | Public | `NONE` | `{ token, fullName, password }` | Single-use invite token; activates user + membership | `{ user }` | `400`, `409`, `422` | `AUTH_SENSITIVE` / `auth.invite_accepted` |
| `API-008` | `GET /auth/me` | Auth | `NONE` | - | Returns profile, roles, tenant memberships/assignments, MFA status | `{ user, tenants, permissions }` | `401` | `STANDARD` |
| `API-009` | `POST /auth/mfa/setup` | Auth | `NONE` | - | Generates TOTP secret + otpauth URI + recovery codes | `{ qrDataUrl, manualKey, backupCodes }` | `401`, `409` | `STANDARD` / `auth.mfa_setup` |
| `API-010` | `POST /auth/mfa/enable` | Auth | `NONE` | `{ code }` | Verifies valid TOTP before enabling | `{ mfaEnabled: true }` | `422` | `STANDARD` / `auth.mfa_enabled` |
| `API-011` | `GET /auth/sessions` | Auth | `NONE` | - | Lists active `user_sessions` (IP, UA, last seen) | `SessionDto[]` | `401` | `STANDARD` |
| `API-012` | `DELETE /auth/sessions/:sessionId` | Auth (`PERM-099` or own) | `NONE` | Path `sessionId` | Revokes target session + Redis cache block | `{ revoked: true }` | `403`, `404` | `STANDARD` / `auth.session_revoked` |
| `API-013` | `POST /auth/ws-ticket` | Auth | `NONE` | - | Issues 30s single-use WebSocket handshake ticket | `{ ticket }` | `401` | `STANDARD` |

---

## 2. CRM & Sales Pipeline (`API-014` – `API-025`, `MOD-001` & `MOD-014`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-014` | `GET /crm/leads` | `PERM-012` | `PLATFORM` | Query: `stage`, `sourceId`, `assignedTo`, `search`, `page`, `limit` | Scope `A/O` restricts Sales Agent to own/assigned | `LeadSummaryDto[]` | `OFFSET` / - | - |
| `API-015` | `POST /crm/leads` | `PERM-013` | `PLATFORM` | `{ businessName, ownerName, phone, email?, niche, socialHandle?, sourceId?, estimatedMonthlyOrders?, notes? }` | Normalizes BD phone; checks duplicates (warns or returns conflict if `confirmDuplicate=false`) | `LeadDto` + `duplicateWarnings` | - / `YES` | `crm.lead.created` |
| `API-016` | `GET /crm/leads/:leadId` | `PERM-012` | `PLATFORM` | Path `leadId` | Scope verified server-side | `LeadDetailDto` | - | - |
| `API-017` | `PATCH /crm/leads/:leadId` | `PERM-014` | `PLATFORM` | `{ stage?, lostReason?, competitorName?, ... }` | `LOST` requires `lostReason`; `WON` validated | `LeadDetailDto` | - | `crm.lead.updated` |
| `API-018` | `POST /crm/leads/:leadId/assign` | `PERM-015` | `PLATFORM` | `{ assignedSalesUserId }` | Target must be active `SALES_AGENT` / manager | `LeadDto` | - | `crm.lead.assigned` |
| `API-019` | `POST /crm/leads/:leadId/activities` | `PERM-014` | `PLATFORM` | `{ activityType, summary, outcome?, nextFollowUpAt? }` | Appends activity + optional follow-up reminder | `LeadActivityDto` | - | `crm.activity.logged` |
| `API-020` | `POST /crm/leads/:leadId/convert` | `PERM-016` | `PLATFORM` | `{ tenantName, slug, planId, ownerEmail, ownerFullName, timezone?, locale? }` | Lead must be `WON`; atomic tx creates `tenant`, `client_profile`, `onboarding_checklist`, `subscription`, invite; idempotent | `{ tenantId, subscriptionId, invitationId }` | - / `YES` | `crm.lead.converted` |
| `API-021` | `DELETE /crm/leads/:leadId` | `PERM-017` | `PLATFORM` | `{ reason }` | Soft-delete only; forbidden if converted | `{ archived: true }` | - | `crm.lead.archived` |
| `API-022` | `GET /crm/proposals` / `POST /crm/proposals` | `PERM-012`/`018` | `PLATFORM` | `{ leadId, planId, proposedMonthlyFeeMinor, scopeSummary, validUntil }` | Integer minor units >= 0 | `ProposalDto` | `OFFSET` / `YES` | `crm.proposal.created` |
| `API-023` | `POST /crm/contracts` | `PERM-018` | `PLATFORM` | `{ leadId, proposalId?, contractNumber, signerName, signedAt, objectKey? }` | Validates R2 attachment key | `ContractDto` | - / `YES` | `crm.contract.recorded` |
| `API-024` | `GET /marketing/campaigns` / `POST /marketing/campaigns` | `PERM-090` | `PLATFORM` | `{ name, channel, utmCampaign?, budgetMinor, spendMinor, startsAt, endsAt? }` | Minor units >= 0 | `CampaignDto` | `OFFSET` / `YES` | `marketing.campaign.saved` |
| `API-025` | `GET /marketing/referrals` / `POST /marketing/referrals` | `PERM-090` | `PLATFORM` | `{ referrerTenantId?, referrerName, referredLeadId, rewardAmountMinor }` | Unique per `referredLeadId` | `ReferralDto` | `OFFSET` | `marketing.referral.saved` |

---

## 3. Clients, Onboarding & Subscriptions (`API-026` – `API-040`, `MOD-002` & `MOD-011`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-026` | `GET /clients` | `PERM-019` | `PLATFORM` | Query: `status`, `planId`, `search`, `page`, `limit` | Platform staff see assigned/all permitted clients | `ClientSummaryDto[]` | `OFFSET` | - |
| `API-027` | `POST /clients` | `PERM-020` | `PLATFORM` | `{ name, slug, ownerEmail, ownerFullName, planId, niche }` | Direct client creation without lead | `{ tenant, invitation }` | - / `YES` | `clients.created` |
| `API-028` | `GET /clients/:tenantId` | `PERM-019` | `TENANT` | Path `tenantId` | Resolves profile, settings, hours, checklist, subscription | `ClientDetailDto` | - | - |
| `API-029` | `PATCH /clients/:tenantId/profile` | `PERM-021` | `TENANT` | `{ brandName, escalationContactName, escalationPhone, returnAddress, refundPolicyText, deliveryPolicyText }` | BD phone validated | `ClientProfileDto` | - | `clients.profile_updated` |
| `API-030` | `PATCH /clients/:tenantId/settings` | `PERM-021` | `TENANT` | `{ codVerificationRequired, codMaxAttempts, portalShowConversations, aiEnabled, refundClientApprovalThresholdMinor, ... }` | Enabling `aiEnabled` creates/verifies `client_approvals` | `TenantSettingsDto` | - | `clients.settings_updated` |
| `API-031` | `PUT /clients/:tenantId/business-hours` | `PERM-021` | `TENANT` | `{ hours: DayHoursDto[7], holidays: HolidayDto[] }` | Validates `openTime < closeTime` | `BusinessHoursDto` | - | `clients.hours_updated` |
| `API-032` | `PATCH /clients/:tenantId/onboarding/items/:itemKey` | `PERM-023` | `TENANT` | `{ isCompleted, notes? }` | Updates checklist item | `OnboardingChecklistDto` | - | `clients.onboarding_item_updated` |
| `API-033` | `POST /clients/:tenantId/onboarding/complete` | `PERM-023` | `TENANT` | `{ serviceAgreementVersion? }` | Fails (`422`) if any `is_required = true` item incomplete; transitions tenant to `ACTIVE` | `{ tenantStatus: 'ACTIVE' }` | - / `YES` | `clients.activated` |
| `API-034` | `POST /clients/:tenantId/service-agreements/accept` | `PERM-077` | `TENANT` | `{ version, termsHash }` | Records `accepted_by_user_id`, IP, UTC timestamp | `ServiceAgreementDto` | - / `YES` | `clients.agreement_accepted` |
| `API-035` | `POST /clients/:tenantId/suspend` | `PERM-022` | `PLATFORM` | `{ reason }` | Reason required (>= 10 chars) | `{ status: 'SUSPENDED' }` | - | `clients.suspended` |
| `API-036` | `GET /plans` / `POST /plans` / `PATCH /plans/:planId` | `PERM-025`/`024` | `PLATFORM` | `{ code, name, monthlyPriceMinor, includedOrdersQuota, features[] }` | Minor units >= 0 | `PlanDto` | `OFFSET` | `plans.updated` |
| `API-037` | `GET /subscriptions/current` | `PERM-025` | `TENANT` | - | Returns current tenant subscription + live quota usage | `SubscriptionUsageDto` | - | - |
| `API-038` | `POST /subscriptions` / `POST /subscriptions/:id/renew` | `PERM-026` | `TENANT` | `{ planId, billingCycle, autoRenew }` | Updates plan/renews without altering past invoices | `SubscriptionDto` | - / `YES` | `subscriptions.updated` |
| `API-039` | `POST /subscriptions/:id/suspend` / `cancel` | `PERM-027` | `TENANT` | `{ reason }` | State transition checked | `SubscriptionDto` | - | `subscriptions.state_changed` |
| `API-040` | `GET /portal/members` / `POST /portal/members/invite` / `DELETE /portal/members/:memberId` | `PERM-076` | `TENANT` | `{ email, roleCode }` | Restricted to `CLIENT_*` roles only; never assigns platform roles | `TenantMemberDto` | `OFFSET` / `YES` | `portal.member_changed` |

---

## 4. Channels, Webhooks, Widget & Customers (`API-041` – `API-057`, `MOD-003`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-041` | `GET /channels` | `PERM-028` | `TENANT` | - | Never returns secret tokens; returns status + setup guidance | `ChannelConnectionDto[]` | - | - |
| `API-042` | `POST /channels/:provider/connect` | `PERM-029` | `TENANT` | `{ redirectUri, code?, wabaPayload? }` | Generates signed OAuth state nonce in Redis; validates provider callback | `{ authUrl }` or `ChannelConnectionDto` | - / `YES` | `channels.connect_started` |
| `API-043` | `GET /channels/:provider/callback` | Auth/State | `TENANT` | Query: `code`, `state` | Validates Redis state nonce; exchanges long-lived token; holds encrypted Page tokens pending selection (sandbox mode connects directly) | Redirects to UI with `metaSelection` or `connectError` | - | - |
| `API-043A` | `GET /channels/oauth/selections/:selectionId` | `PERM-029` | `TENANT` | - | Visible only to the tenant and user that started OAuth | `MetaOAuthSelectionDto` (no tokens) | - | - |
| `API-043B` | `POST /channels/oauth/selections/:selectionId/complete` | `PERM-029` | `TENANT` | `{ externalAccountId }` | Single-use; subscribes Page webhooks, then stores AES-encrypted token | `ChannelConnectionDto` | - / `YES` | `channels.connected` |
| `API-044` | `POST /channels/:connectionId/disconnect` | `PERM-029` | `TENANT` | `{ reason? }` | Revokes/purges stored credential ciphertext; sets `DISCONNECTED` | `{ disconnected: true }` | - | `channels.disconnected` |
| `API-045` | `GET /webhooks/:provider/events` (alias `/verify`) | Public | `NONE` | Query: `hub.mode`, `hub.verify_token`, `hub.challenge` | Timing-safe verify token compare; returns plain-text `hub.challenge` | `200 text/plain` | - | - |
| `API-046` | `POST /webhooks/:provider/events` | Signature | `WEBHOOK` | Raw body + `X-Hub-Signature-256` / provider token | Captures rawBuffer; verifies HMAC; persists `webhook_events`; deduplicates; enqueues `webhook-ingestion`; returns `200` < 1s | `{ received: true }` | `NATURAL` | `webhook.ingested` |
| `API-047` | `GET /widget/config` (Public) | `widgetKey` | `NONE` | Query: `widgetKey`; checks `Origin` header vs `allowed_origins` | Never returns secrets | `PublicWidgetConfigDto` | - | - |
| `API-048` | `POST /widget/session` (Public) | `widgetKey` | `NONE` | `{ widgetKey, visitorTokenId?, displayName?, consentGiven }` | Origin allowlist + rate limit; returns ephemeral Visitor JWT | `{ visitorJwt, conversationId? }` | - | - |
| `API-049` | `GET /widget/messages` & `POST /widget/messages` | Visitor JWT | `TENANT` | `{ text, tempId }` | Scoped solely to visitor's `conversationId`; rate limited | `WidgetMessageDto` | `CURSOR` / `YES` | - |
| `API-050` | `PUT /portal/widget-config` | `PERM-029` | `TENANT` | `{ allowedOrigins, brandColor, welcomeMessageBn, welcomeMessageEn, isEnabled }` | Validates HTTPS origins | `WidgetConfigDto` | - | `widget.config_updated` |
| `API-051` | `GET /customers` | `PERM-030` | `TENANT` | Query: `search`, `phone`, `page`, `limit` | `phone` hashed to `phone_search_hash` for exact match; PII masked unless `PERM-031` | `CustomerSummaryDto[]` | `OFFSET` | - |
| `API-052` | `POST /customers` | `PERM-032` | `TENANT` | `{ displayName, phone?, email?, district?, area?, addressLine? }` | Encrypts PII + computes `phone_search_hash`; checks duplicates | `CustomerDto` | - / `YES` | `customers.created` |
| `API-053` | `GET /customers/:customerId` | `PERM-030` | `TENANT` | Path `customerId` | Returns linked identities, order count, RTO count (PII masked unless `PERM-031`) | `CustomerDetailDto` | - | `customers.pii_viewed` (if unmasked) |
| `API-054` | `PATCH /customers/:customerId` | `PERM-033` | `TENANT` | Partial customer fields | Re-encrypts updated PII fields | `CustomerDto` | - | `customers.updated` |
| `API-055` | `POST /customers/:customerId/merge` | `PERM-033` | `TENANT` | `{ sourceCustomerId }` | Re-links identities, conversations, orders atomically; marks source merged | `CustomerDetailDto` | - / `YES` | `customers.merged` |

---

## 5. Unified Inbox & Messaging (`API-056` – `API-068`, `MOD-003`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-056` | `GET /conversations` | `PERM-035` | `TENANT` | Query: `channel`, `status`, `priority`, `assignedUserId`, `unreadOnly`, `updatedAfter`, `search`, `page`, `limit` | Scope `ASSIGNED`/`TEAM` filtered; client portal excludes internal notes | `ConversationListDto[]` | `OFFSET` | - |
| `API-057` | `GET /conversations/:conversationId` | `PERM-035` | `TENANT` | Path `conversationId` | Returns customer summary, linked orders, tags, 24h window expiry timestamp | `ConversationDetailDto` | - | - |
| `API-058` | `POST /conversations/:conversationId/assign` | `PERM-036` | `TENANT` | `{ assignedUserId?, assignedTeamId?, reason? }` | Verifies assignee has active `staff_client_assignments` or tenant membership | `ConversationDto` | - | `inbox.assigned` |
| `API-059` | `POST /conversations/:conversationId/resolve` | `PERM-037` | `TENANT` | `{ resolutionNote? }` | Records `resolved_at`; closes active SLA clock | `ConversationDto` | - | `inbox.resolved` |
| `API-060` | `POST /conversations/:conversationId/reopen` | `PERM-037` | `TENANT` | `{ reason? }` | Transitions `RESOLVED`/`ARCHIVED` -> `OPEN` | `ConversationDto` | - | `inbox.reopened` |
| `API-061` | `POST /conversations/:conversationId/tags` | `PERM-037` | `TENANT` | `{ tags: string[] }` | Max 15 tags per thread | `{ tags }` | - | `inbox.tags_updated` |
| `API-062` | `GET /conversations/:conversationId/messages` | `PERM-035` | `TENANT` | Query: `cursor`, `limit`, `afterMessageId` | Cursor pagination for timeline performance | `MessageDto[]` | `CURSOR` | - |
| `API-063` | `POST /conversations/:conversationId/messages` | `PERM-038` | `TENANT` | `{ type, text?, attachmentKeys?, templateName?, templateVars?, replyToMessageId?, useHumanAgentTag? }` | Checks `channel_connection` `ACTIVE`; checks 24h window/`HUMAN_AGENT`/WA template policy BEFORE persisting `QUEUED` + outbox | `MessageDto` (`status: 'QUEUED'`) | - / `YES` | `inbox.message_queued` |
| `API-064` | `POST /conversations/:conversationId/attachments/presign` | `PERM-038` | `TENANT` | `{ fileName, mimeType, sizeBytes }` | Allowlist (`jpg,png,webp,pdf,mp4,mp3`), max 15 MB; returns R2 presigned PUT URL | `{ uploadUrl, objectKey }` | - | - |
| `API-065` | `GET /conversations/:conversationId/notes` | `PERM-039` | `TENANT` | Path `conversationId` | **Forbidden (`403`)** for `CLIENT_*` unless explicit policy flag | `InternalNoteDto[]` | `OFFSET` | - |
| `API-066` | `POST /conversations/:conversationId/notes` | `PERM-040` | `TENANT` | `{ body }` | Stored strictly in `internal_notes`, never queued to provider | `InternalNoteDto` | - | `inbox.note_created` |
| `API-067` | `GET /saved-replies` / `POST /saved-replies` / `PATCH /saved-replies/:id` / `DELETE /saved-replies/:id` | `PERM-035`/`041` | `TENANT` | `{ shortcut, title, bodyBn?, bodyEn, channelScope? }` | Unique shortcut per tenant | `SavedReplyDto` | `OFFSET` | `inbox.saved_reply_changed` |
| `API-068` | `POST /conversations/:conversationId/ai-suggest` | `PERM-038` | `TENANT` | `{ taskType: 'SUGGEST_REPLY' \| 'SUMMARY' \| 'EXTRACT_ORDER' }` | Checks `tenant_settings.ai_enabled`; redacts PII; returns AI draft only (never sends!) | `{ suggestionId, text, disclaimer: 'AI_GENERATED_REVIEW_REQUIRED' }` | - | `ai.suggestion_generated` |

---

## 6. Product Catalogue & Inventory (`API-069` – `API-077`, `MOD-008`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-069` | `GET /catalog/categories` / `POST /catalog/categories` | `PERM-061`/`063` | `TENANT` | `{ name, parentId? }` | Unique lowercase name per tenant | `CategoryDto` | `OFFSET` | `catalog.category_saved` |
| `API-070` | `GET /products` | `PERM-061` | `TENANT` | Query: `categoryId`, `isActive`, `lowStockOnly`, `search`, `page`, `limit` | Strips `costPriceMinor` unless user has `PERM-062` | `ProductListDto[]` | `OFFSET` | - |
| `API-071` | `POST /products` | `PERM-063` | `TENANT` | `{ name, categoryId?, description?, variants: [{ sku, variantName, sellingPriceMinor, costPriceMinor?, stockQuantity, lowStockThreshold }] }` | Unique `sku` per tenant; prices >= 0 integer poysha | `ProductDetailDto` | - / `YES` | `catalog.product_created` |
| `API-072` | `GET /products/:productId` | `PERM-061` | `TENANT` | Path `productId` | Strips cost price if unauthorized | `ProductDetailDto` | - | - |
| `API-073` | `PATCH /products/:productId` | `PERM-063` | `TENANT` | Partial product & variants | Updating price never alters past `order_items` | `ProductDetailDto` | - | `catalog.product_updated` |
| `API-074` | `POST /products/:productId/variants/:variantId/adjust-stock` | `PERM-064` | `TENANT` | `{ quantityDelta, reason }` | Reason >= 5 chars; atomic update + `inventory_movements` insert | `VariantDto` | - / `YES` | `catalog.stock_adjusted` |
| `API-075` | `GET /inventory/movements` | `PERM-061` | `TENANT` | Query: `variantId`, `movementType`, `from`, `to` | Append-only ledger view | `InventoryMovementDto[]` | `OFFSET` | - |
| `API-076` | `POST /products/import` | `PERM-063` | `TENANT` | Multipart CSV (`<= 5 MB`) | Validates all rows; commits valid/all atomically per mode; generates downloadable CSV error report on failures | `{ importedCount, failedCount, errorReportUrl? }` | - / `YES` | `catalog.csv_imported` |
| `API-077` | `GET /products/export` | `PERM-061` | `TENANT` | Query: `format=csv` | Tenant-scoped export | CSV stream / signed URL | - | `catalog.exported` |

---

## 7. Orders & COD Verification (`API-078` – `API-092`, `MOD-004` & `MOD-005`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-078` | `GET /orders` | `PERM-042` | `TENANT` | Query: `status`, `paymentMethod`, `customerId`, `dateFrom`, `dateTo`, `search`, `page`, `limit` | Scope `ASSIGNED` applied for Ops Exec | `OrderSummaryDto[]` | `OFFSET` | - |
| `API-079` | `POST /orders` | `PERM-043` | `TENANT` | `{ customerId, sourceConversationId?, paymentMethod, items: [{ productVariantId, quantity }], shippingAddress: { recipientName, phone, district, area, addressLine }, discountMinor, deliveryFeeMinor, notes? }` | Server calculates `subtotalMinor`, `totalMinor`, `codCollectibleMinor`; snapshots items; creates `order_status_history` + COD `verification_task`; checks duplicate warning | `OrderDetailDto` | - / `YES` | `orders.created` |
| `API-080` | `POST /orders/import` | `PERM-043` | `TENANT` | Multipart CSV | Validates variants/phones/addresses; generates error report | `{ createdCount, failedCount, errorReportUrl? }` | - / `YES` | `orders.imported` |
| `API-081` | `GET /orders/:orderId` | `PERM-042` | `TENANT` | Path `orderId` | Includes items, status history, verification, shipments, returns | `OrderDetailDto` | - | - |
| `API-082` | `PATCH /orders/:orderId` | `PERM-044` | `TENANT` | Editable address/notes when `DRAFT`/`PENDING_VERIFICATION` | Forbidden once `COURIER_BOOKED`+ | `OrderDetailDto` | - | `orders.updated` |
| `API-083` | `POST /orders/:orderId/status` | `PERM-044` | `TENANT` | `{ toStatus, reason? }` | Enforces strict state transition graph; invalid transitions return `422 INVALID_STATE_TRANSITION` | `OrderDetailDto` | - | `orders.status_changed` |
| `API-084` | `POST /orders/:orderId/cancel-request` | `PERM-045` | `TENANT` | `{ reason }` | Cancels immediately if `DRAFT`/`PENDING_VERIFICATION` or below threshold; creates `client_approvals` if `CONFIRMED`+ or high value | `{ status, approvalId? }` | - / `YES` | `orders.cancel_requested` |
| `API-085` | `POST /orders/:orderId/cancel-approve` | `PERM-046` | `TENANT` | `{ decision: 'APPROVED' \| 'REJECTED', reason }` | Releases reserved stock if approved | `OrderDetailDto` | - | `orders.cancel_decided` |
| `API-086` | `POST /orders/:orderId/notes` | `PERM-044` | `TENANT` | `{ body, isClientVisible }` | Client users cannot see `isClientVisible=false` notes | `OrderNoteDto` | - | `orders.note_added` |
| `API-087` | `GET /verification-tasks` | `PERM-048` | `TENANT` | Query: `status`, `assignedUserId`, `dueOnly`, `page`, `limit` | Includes advisory risk flags & attempt count | `VerificationTaskDto[]` | `OFFSET` | - |
| `API-088` | `POST /verification-tasks/:taskId/assign` | `PERM-050` | `TENANT` | `{ assignedUserId }` | Verifies staff assignment to tenant | `VerificationTaskDto` | - | `verification.assigned` |
| `API-089` | `POST /verification-tasks/:taskId/attempts` | `PERM-049` | `TENANT` | `{ outcome, notes?, callbackAt? }` | `CALLBACK_REQUESTED` requires `callbackAt > NOW()`; `CONFIRMED` transitions order to `CONFIRMED` + `READY_TO_SHIP`; max attempts escalates | `{ task, orderStatus }` | - / `YES` | `verification.attempt_logged` |
| `API-090` | `POST /verification-tasks/:taskId/callback` | `PERM-049` | `TENANT` | `{ scheduledFor, notes? }` | Schedules delayed BullMQ job | `CallbackScheduleDto` | - | `verification.callback_scheduled` |

---

## 8. Courier & Returns/Refunds (`API-091` – `API-108`, `MOD-006` & `MOD-007`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-091` | `GET /couriers/providers` & `GET /couriers/accounts` | `PERM-052` | `TENANT` | - | Never returns decrypted API keys | `CourierAccountDto[]` | - | - |
| `API-092` | `POST /couriers/accounts` / `PATCH /couriers/accounts/:id` | `PERM-051` | `TENANT` | `{ providerCode, accountLabel, ownershipType, credentials, isDefault }` | Encrypts credentials; verifies connectivity if supported | `CourierAccountDto` | - | `courier.account_saved` |
| `API-093` | `GET /couriers/accounts/:id/areas` | `PERM-052` | `TENANT` | Query: `search` | Fetches/caches provider cities/zones/areas | `CourierAreaDto[]` | - | - |
| `API-094` | `GET /shipments` | `PERM-052` | `TENANT` | Query: `status`, `providerCode`, `reconciliationRequired`, `page`, `limit` | Separates `UNKNOWN` shipments cleanly | `ShipmentDto[]` | `OFFSET` | - |
| `API-095` | `POST /shipments` | `PERM-053` | `TENANT` | `{ orderId, courierAccountId, pickupStoreId?, codAmountMinor?, parcelWeightGrams?, notes? }` | Order must be `READY_TO_SHIP`; acquires lock; checks no active shipment exists; handles timeout as `UNKNOWN` (`reconciliationRequired=true`) | `ShipmentDto` | - / `YES` | `courier.shipment_booked` |
| `API-096` | `POST /shipments/bulk-book` | `PERM-053` | `TENANT` | `{ orderIds[], courierAccountId }` | Preflight validation returns per-order pass/fail before enqueueing async `courier-booking` jobs | `{ batchId, acceptedOrderIds, rejected }` | - / `YES` | `courier.bulk_booked` |
| `API-097` | `GET /shipments/:shipmentId/tracking` | `PERM-052` | `TENANT` | Path `shipmentId` | Returns stored `shipment_events` + optional live provider sync (`?refresh=true`) | `ShipmentTrackingDto` | - | - |
| `API-098` | `POST /shipments/:shipmentId/reconcile` | `PERM-053` | `TENANT` | Path `shipmentId` | Queries provider by order ref/invoice to resolve `UNKNOWN` state | `ShipmentDto` | - | `courier.reconciled` |
| `API-099` | `POST /shipments/:shipmentId/cancel` | `PERM-054` | `TENANT` | `{ reason }` | Calls provider cancel if supported before pickup; else marks manual cancel check | `ShipmentDto` | - | `courier.cancelled` |
| `API-100` | `GET /couriers/settlements` / `POST /couriers/settlements` | `PERM-055` | `TENANT` | `{ courierProviderId, shipmentId?, settlementReference, codCollectedMinor, courierFeeMinor, settledAt }` | Computes `netPayoutMinor = codCollectedMinor - courierFeeMinor` | `CourierSettlementDto` | `OFFSET` / `YES` | `courier.settlement_recorded` |
| `API-101` | `GET /returns` | `PERM-056` | `TENANT` | Query: `status`, `requestType`, `page`, `limit` | - | `ReturnSummaryDto[]` | `OFFSET` | - |
| `API-102` | `POST /returns` | `PERM-057` | `TENANT` | `{ orderId, requestType, reasonCode, reasonDetails?, items: [{ orderItemId, quantityRequested }], evidenceKeys? }` | Validates `quantityRequested <= deliveredQuantity` | `ReturnDetailDto` | - / `YES` | `returns.created` |
| `API-103` | `GET /returns/:returnId` | `PERM-056` | `TENANT` | Path `returnId` | Signed R2 read URLs for evidence photos | `ReturnDetailDto` | - | - |
| `API-104` | `POST /returns/:returnId/approve` / `reject` | `PERM-058` | `TENANT` | `{ comments }` | Transitions `REQUESTED` -> `APPROVED` / `REJECTED` | `ReturnDetailDto` | - | `returns.decided` |
| `API-105` | `POST /returns/:returnId/receive` | `PERM-058` | `TENANT` | `{ receivedCondition, items: [{ returnItemId, quantityReceived, restockApproved }] }` | Restocks variants via `CatalogService` if `restockApproved` | `ReturnDetailDto` | - / `YES` | `returns.received` |
| `API-106` | `POST /returns/:returnId/refunds` | `PERM-057` | `TENANT` | `{ method, overrideAmountMinor?, overrideReason? }` | Server calculates `eligibleAmountMinor`; override requires `PERM-059`; creates `client_approvals` if threshold exceeded | `RefundDto` | - / `YES` | `refunds.requested` |
| `API-107` | `POST /refunds/:refundId/approve` / `execute` | `PERM-059`/`060` | `TENANT` | `{ providerReference?, notes? }` | Maker-checker (`requested_by <> approved_by <> executed_by` or client approval check) | `RefundDto` | - / `YES` | `refunds.executed` |
| `API-108` | `POST /returns/:returnId/exchange` | `PERM-058` | `TENANT` | `{ replacementItems[], shippingAddress }` | Creates linked replacement order (`exchange_orders`) atomically | `{ returnRequest, replacementOrder }` | - / `YES` | `returns.exchange_created` |

---

## 9. Workforce, QA & SLA (`API-109` – `API-128`, `MOD-009` & `MOD-010`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-109` | `GET /employees` / `POST /employees` | `PERM-065`/`066` | `PLATFORM` | `{ email, fullName, employeeCode, department, jobTitle, managerUserId?, roleCode, joinedOn }` | Creates user invite + `employees` row | `EmployeeDto` | `OFFSET` / `YES` | `workforce.employee_created` |
| `API-110` | `PATCH /employees/:employeeId` | `PERM-066` | `PLATFORM` | `{ department?, jobTitle?, employmentStatus?, terminatedOn? }` | `TERMINATED`/`SUSPENDED` revokes all active sessions + Redis block + lists open tasks | `{ employee, openTasksToReassign }` | - | `workforce.employee_updated` |
| `API-111` | `GET /employees/:employeeId/client-assignments` / `PUT` | `PERM-066` | `PLATFORM` | `{ assignments: [{ tenantId, assignmentRole, startsAt, endsAt? }] }` | Explicit staff-to-tenant whitelist | `StaffAssignmentDto[]` | - | `workforce.assignments_updated` |
| `API-112` | `GET /teams` / `POST /teams` / `PUT /teams/:teamId/members` | `PERM-065`/`066` | `PLATFORM` | `{ name, leadUserId, employeeIds[], tenantIds[] }` | Updates `team_members` & `team_client_assignments` | `TeamDetailDto` | `OFFSET` | `workforce.team_saved` |
| `API-113` | `GET /shifts` / `POST /shifts` / `POST /shifts/:shiftId/handover` | `PERM-067`/`071` | `PLATFORM` | `{ employeeId, shiftDate, startTime, endTime }` / `{ handoverNotes, reassignToUserId? }` | Logs shift handover and reassigns pending tasks | `ShiftDto` | `OFFSET` | `workforce.shift_handover` |
| `API-114` | `POST /attendance/clock-in` / `clock-out` / `PATCH /attendance/:id` | `PERM-067` (patch) | `PLATFORM` | `{ correctionReason?, clockInAt?, clockOutAt? }` | Corrections require non-empty reason + audit | `AttendanceDto` | - | `workforce.attendance_logged` |
| `API-115` | `GET /leaves` / `POST /leaves` / `POST /leaves/:leaveId/decide` | `PERM-065`/`067` | `PLATFORM` | `{ leaveType, startDate, endDate, reason }` / `{ decision }` | Validates date range | `LeaveRequestDto` | `OFFSET` | `workforce.leave_decided` |
| `API-116` | `GET /tasks` / `POST /tasks` | `PERM-068`/`069` | `TENANT` | `{ title, taskType, priority, assignedUserId?, dueAt?, relatedEntityType?, relatedEntityId? }` | Tenant-scoped or internal task | `TaskDto` | `OFFSET` / `YES` | `tasks.created` |
| `API-117` | `POST /tasks/:taskId/assign` / `complete` / `comments` | `PERM-070`/`071` | `TENANT` | `{ assignedUserId }` / `{ completionNote? }` / `{ body }` | Validates scope & completion | `TaskDto` | - | `tasks.updated` |
| `API-118` | `GET /qa/templates` / `POST /qa/templates` / `POST /qa/templates/:id/versions` | `PERM-073`/`072` | `TENANT` | `{ name, reviewTarget, criteria[], passThreshold }` | Publishing freezes checklist version | `QaTemplateDto` | `OFFSET` | `qa.template_published` |
| `API-119` | `GET /qa/reviews` / `POST /qa/reviews` | `PERM-073`/`074` | `TENANT` | `{ checklistId, targetType, targetId, items: [{ criterionKey, score, evidenceNote }], severity, feedback, createReworkTask }` | Source entity read-only; optionally creates rework task | `QaReviewDetailDto` | `OFFSET` / `YES` | `qa.review_submitted` |
| `API-120` | `POST /qa/reviews/:reviewId/acknowledge` | `PERM-073` | `TENANT` | `{ comment? }` | Restricted to `reviewed_user_id` | `QaReviewDto` | - | `qa.review_acknowledged` |
| `API-121` | `GET /sla/policies` / `PUT /sla/policies` | `PERM-075` | `TENANT` | `{ targetType, priority, firstResponseMinutes, resolutionMinutes, useBusinessHours }` | Integer minutes > 0 | `SlaPolicyDto` | - | `sla.policy_saved` |

---

## 10. Reports, Finance, Automation, Knowledge, Support, Privacy & Platform (`API-122` – `API-154`)

| ID | Method & Path | Perm | Tenant | Request / Query Summary | Rules / Validation | Success | Pag / Idem | Audit |
|---|---|---|---|---|---|---|---|---|
| `API-122` | `GET /reports/operations` / `orders` / `courier` / `staff` / `clients` / `finance` | `PERM-078` or `079` | `TENANT` / `PLATFORM` | Query: `dateFrom`, `dateTo`, `groupBy` (`day`\|`week`\|`month`), `timezone` | Uses tenant timezone; labels unverified provider data; keeps COD separate from Operix revenue | `ReportPayloadDto` | - | - |
| `API-123` | `POST /reports/exports` | `PERM-080` | `TENANT` | `{ reportKey, format, filters }` | Enqueues BullMQ `report-generation`; returns `202` | `ReportExportDto` | - / `YES` | `reports.export_requested` |
| `API-124` | `GET /reports/exports/:exportId` | `PERM-080` | `TENANT` | Path `exportId` | Returns status + 15-min signed R2 download URL when `READY` | `ReportExportDto` | - | `reports.export_downloaded` |
| `API-125` | `GET /invoices` / `POST /invoices` / `GET /invoices/:id` | `PERM-081`/`082` | `TENANT` | `{ tenantId, items[], dueAt }` | Minor units; `DRAFT` editable | `InvoiceDto` | `OFFSET` / `YES` | `finance.invoice_created` |
| `API-126` | `POST /invoices/:invoiceId/issue` | `PERM-083` | `TENANT` | - | Locks invoice (`ISSUED`); triggers PDF generation + notification | `InvoiceDto` | - / `YES` | `finance.invoice_issued` |
| `API-127` | `POST /invoices/:invoiceId/adjustments` | `PERM-083` | `TENANT` | `{ adjustmentType, amountMinor, reason }` | Maker-checker (`created_by <> approved_by`) | `AdjustmentDto` | - / `YES` | `finance.adjustment_created` |
| `API-128` | `POST /invoices/:invoiceId/pay` | `PERM-081` | `TENANT` | `{ provider: 'SSLCOMMERZ' \| 'BKASH' \| 'NAGAD' }` | Initializes gateway session; returns `gatewayUrl` | `{ paymentId, gatewayUrl }` | - / `YES` | `finance.payment_initiated` |
| `API-129` | `POST /payments/webhooks/:provider` | Signature/Verify | `WEBHOOK` | Gateway IPN/callback payload | Performs **mandatory server-to-server validation API** before marking `VALIDATED` & `PAID` | `{ status }` | `NATURAL` | `finance.payment_validated` |
| `API-130` | `GET /payments` / `POST /payments/reconcile` | `PERM-084`/`085` | `TENANT` | `{ invoiceId, provider, providerReference, amountMinor, paidAt, proofObjectKey? }` | Manual bank/MFS reconciliation | `PaymentDto` | `OFFSET` / `YES` | `finance.payment_reconciled` |
| `API-131` | `GET /expenses` / `POST /expenses` / `POST /expenses/:id/approve` | `PERM-086`–`088` | `PLATFORM` | `{ categoryId, vendorId?, allocatedTenantId?, description, amountMinor, incurredOn }` | Maker-checker on approval | `ExpenseDto` | `OFFSET` / `YES` | `finance.expense_changed` |
| `API-132` | `GET /payroll` / `POST /payroll` / `POST /payroll/:id/approve` | `PERM-089` | `PLATFORM` | `{ employeeId, periodMonth, baseSalaryMinor, bonusMinor, deductionMinor }` | Server computes `netPayMinor` | `SalaryRecordDto` | `OFFSET` / `YES` | `finance.payroll_saved` |
| `API-133` | `GET /notifications` / `POST /notifications/:id/read` / `POST /notifications/read-all` | `PERM-091` | `TENANT` | Query: `unreadOnly`, `cursor`, `limit` | Scoped to `recipient_user_id` | `NotificationDto[]` | `CURSOR` | - |
| `API-134` | `GET /notifications/preferences` / `PUT /notifications/preferences` | `PERM-091` | `NONE` | `{ preferences[] }` | Quiet hours validated | `NotificationPrefDto[]` | - | `notifications.prefs_updated` |
| `API-135` | `GET /workflows` / `POST /workflows` / `POST /workflows/:id/activate` | `PERM-093`/`094` | `TENANT` | `{ name, triggerEvent, definitionJson }` | Editing active workflow spawns new version; validates no direct cycle | `WorkflowDto` | `OFFSET` / `YES` | `automation.workflow_activated` |
| `API-136` | `GET /workflows/:id/runs` / `POST /workflows/runs/:runId/retry` | `PERM-093`/`095` | `TENANT` | Path `runId` | Enforces max depth <= 5 | `WorkflowRunDto[]` | `OFFSET` | `automation.run_retried` |
| `API-137` | `GET /knowledge/articles` / `POST /knowledge/articles` / `PATCH /knowledge/articles/:id` | `PERM-096`/`097` | `TENANT` | `{ categoryId, title, visibility, bodyMarkdown, tags[], requiresAcknowledgment, reviewDueAt? }` | Client roles see only `TENANT_SHARED` for their tenant; retired excluded from active search | `KnowledgeArticleDto` | `OFFSET` | `knowledge.article_saved` |
| `API-138` | `POST /knowledge/articles/:articleId/acknowledge` | `PERM-096` | `PLATFORM` | `{ versionId }` | Records `employee_acknowledgments` | `{ acknowledged: true }` | - / `YES` | `knowledge.acknowledged` |
| `API-139` | `GET /portal/approvals` / `POST /portal/approvals/:approvalId/decide` | `PERM-077` | `TENANT` | `{ decision: 'APPROVED' \| 'REJECTED', reason }` | Records actor, timestamp, triggers downstream action | `ClientApprovalDto` | `OFFSET` | `portal.approval_decided` |
| `API-140` | `GET /tickets` / `POST /tickets` / `GET /tickets/:id` | `PERM-103`/`104` | `TENANT` | `{ category, priority, subject, body, relatedEntityType?, relatedEntityId? }` | Strips `isInternalNote=true` messages from client users | `TicketDetailDto` | `OFFSET` / `YES` | `support.ticket_created` |
| `API-141` | `POST /tickets/:ticketId/messages` / `assign` / `status` / `csat` | `PERM-104`/`105` | `TENANT` | `{ body, isInternalNote }` / `{ score, comment }` | `isInternalNote=true` requires `PERM-105` | `TicketMessageDto` | - | `support.ticket_updated` |
| `API-142` | `GET /audit-logs` | `PERM-098` | `TENANT` / `PLATFORM` | Query: `entityType`, `entityId`, `action`, `actorUserId`, `cursor`, `limit` | Redacted read-only append-only feed | `AuditLogDto[]` | `CURSOR` | - |
| `API-143` | `GET /data-requests` / `POST /data-requests` / `POST /data-requests/:id/approve` | `PERM-100`/`101` | `TENANT` | `{ requestType, subjectCustomerId?, reason }` | Maker-checker (`requested_by <> approved_by`); triggers BullMQ `data-export` | `DataRequestDto` | `OFFSET` / `YES` | `security.data_request_changed` |
| `API-144` | `GET /admin/health` / `GET /health/live` / `GET /health/ready` | Public (live/ready) / `PERM-001` | `PLATFORM` | - | Separates DB/Redis/R2 health from external Meta/Courier health | `SystemHealthDto` | - | - |
| `API-145` | `GET /admin/webhooks` / `POST /admin/webhooks/:eventId/replay` | `PERM-007`/`009` | `PLATFORM` | `{ reason }` | Idempotent replay via `webhook-ingestion` queue | `WebhookEventDto` | `OFFSET` | `platform.webhook_replayed` |
| `API-146` | `GET /admin/jobs/failures` / `POST /admin/jobs/failures/:id/retry` | `PERM-008`/`009` | `PLATFORM` | `{ reason }` | Requires reason; checks reconciliation flag for courier/payments | `JobFailureDto` | `OFFSET` | `platform.job_retried` |
| `API-147` | `GET /admin/feature-flags` / `PATCH /admin/feature-flags/:key` | `PERM-010` | `PLATFORM` | `{ defaultEnabled?, tenantOverrides? }` | Audited flag toggle | `FeatureFlagDto` | - | `platform.flag_updated` |
| `API-148` | `GET /admin/backups` / `POST /admin/backups/drills` | `PERM-011` | `PLATFORM` | `{ status, rpoMinutes, rtoMinutes, notes }` | Records verified restore drill evidence | `BackupRecordDto` | `OFFSET` | `platform.restore_drill_logged` |
| `API-149` | `GET /admin/users` / `PATCH /admin/users/:userId` | `PERM-003`/`004` | `PLATFORM` | `{ status?, resetMfa?, roleAssignments? }` | Suspend/terminate revokes all active sessions | `AdminUserDto` | `OFFSET` | `platform.user_updated` |
| `API-150` | `GET /admin/settings` / `PATCH /admin/settings` | `PERM-002` | `PLATFORM` | `{ maintenanceMode, maintenanceMessage?, defaultRetentionDays }` | Audited global settings change | `PlatformSettingsDto` | - | `platform.settings_updated` |
| `API-151` | `GET /security/api-keys` / `POST /security/api-keys` / `DELETE /security/api-keys/:id` | `PERM-102` | `TENANT` | `{ name, permissions[], expiresAt? }` | Returns plaintext secret **once** on create; stores SHA-256 hash | `ApiKeyCreatedDto` | `OFFSET` / `YES` | `security.api_key_changed` |
| `API-152` | `GET /security/consents` / `POST /security/consents` | `PERM-098` | `TENANT` | `{ subjectType, subjectId, consentType, granted, evidenceRef? }` | Append-only consent ledger (`DB-113`) | `ConsentRecordDto` | `OFFSET` | `security.consent_recorded` |
| `API-153` | `POST /webhooks/courier/:provider` | Signature/Token | `WEBHOOK` | Provider tracking payload | Verifies provider token/HMAC; persists `webhook_events`; normalizes `shipment_events` | `{ received: true }` | `NATURAL` | `courier.webhook_ingested` |
| `API-154` | `POST /sla/events/override` | `PERM-075` | `TENANT` | `{ entityType, entityId, action: 'PAUSE' \| 'RESUME' \| 'OVERRIDE', reason }` | Reason >= 10 chars required | `SlaEventDto` | - | `sla.overridden` |
