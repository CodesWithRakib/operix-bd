# 09 — External Integration Specifications

**Tracker & Readiness Matrix:** [INTEGRATION-TRACKER.md](file:///C:/Sofof_tech_2026/operix-bd/docs/INTEGRATION-TRACKER.md)  
**Core Rules (`ADR-008`, `ADR-010`):** Official APIs only; never collect social account passwords; verify all webhook signatures against **raw request body bytes**; treat provider timeouts as `UNKNOWN` and reconcile before retry; keep manual operational fallbacks available.

---

## 1. Meta Facebook Messenger & Instagram Messaging (`MOD-003`)

| Dimension | Specification |
|---|---|
| **Official Providers & Docs** | Meta Messenger Platform & Instagram Messaging via Meta Graph API (`v26.0` current; verify latest non-deprecated version prior to release). Official docs: `developers.facebook.com/docs/messenger-platform` & `developers.facebook.com/docs/graph-api/webhooks/getting-started`. |
| **Required Permissions** | Messenger: `pages_messaging`, `pages_manage_metadata`, `pages_show_list`. Instagram: `instagram_basic`, `instagram_manage_messages` (`instagram_business_manage_messages`), `pages_manage_metadata`, `pages_show_list`. Extended 7-day support replies require `HUMAN_AGENT` tag approval. |
| **Business & App Review** | Meta App starts in **Development Mode** (only App Admins/Developers/Testers receive webhooks). Live customer traffic requires **Meta Business Verification** + **Meta App Review** screencasts proving visible human-agent inbox workflow. |
| **Authentication & Token Lifecycle** | Standard Meta OAuth 2.0 flow initiated by `CLIENT_OWNER`. Backend exchanges short-lived user token for long-lived Page Access Token, stores encrypted JSON inside `channel_credentials`, and subscribes Page/IG account to webhooks (`POST /{page-id}/subscribed_apps`). Valid OAuth redirect URIs: `<API_PUBLIC_URL>/api/v1/channels/{META_MESSENGER,META_INSTAGRAM}/callback`. The user who started the flow picks the Page / Instagram account before it is bound. Login also requests `business_management` (and `pages_read_engagement` for Instagram). Monitor token expiry/revocation (`error.code = 190`) and transition connection to `EXPIRED`/`REVOKED` with one-click reauth UI. |
| **Webhook Setup & Verification** | Register `<API_PUBLIC_URL>/api/v1/webhooks/meta/events` as the single callback URL. `GET` on it (also `/verify`) validates `hub.mode === 'subscribe'` & `hub.verify_token`, echoing `hub.challenge` plain text (`200`). `POST /api/v1/webhooks/meta/events` validates `X-Hub-Signature-256: sha256=<hex>` using `crypto.timingSafeEqual` over **raw request Buffer** keyed by `META_APP_SECRET`. |
| **Event Types & Messaging Rules** | `messages`, `messaging_postbacks`, `message_deliveries`, `message_reads`, `messaging_referrals`. Enforce **24-hour standard messaging window** from `last_customer_message_at`. Outside 24h, allow manual human agent reply ONLY if `< 7 days` AND `HUMAN_AGENT` permission is approved (`messaging_type=MESSAGE_TAG, tag=HUMAN_AGENT`) — **never** use `HUMAN_AGENT` for automated messages (`MOD-016` blocks automated sends outside 24h). |
| **Rate Limits, Errors & Testing** | Respect Graph API `X-Business-Use-Case-Usage` headers; backoff on `429`/`4`/`17`/`613`. Permanent `4xx` policy errors (`#10` window closed, `#551` user unavailable) mark message `FAILED` immediately without infinite retries. Test via Meta Test Users / App Role testers + mocked Graph API contract harness in CI. |
| **Production Activation Checklist** | Business verified, App Review permissions approved, Privacy Policy & Data Deletion callback URLs live, App switched to Live mode, `META_APP_SECRET` in secret manager, test Page E2E verified. |

---

## 2. WhatsApp Business Platform (Cloud API) (`MOD-003` & `MOD-015`)

| Dimension | Specification |
|---|---|
| **Official Provider & Docs** | Meta WhatsApp Cloud API (`graph.facebook.com/v26.0/{phone-number-id}/messages`). Docs: `developers.facebook.com/docs/whatsapp/cloud-api`. |
| **Permissions & Onboarding** | `whatsapp_business_messaging`, `whatsapp_business_management`. Onboard seller numbers via **Meta Embedded Signup** popup (`POST /channels/whatsapp/connect`), subscribe client `WABA_ID` (`POST /{waba-id}/subscribed_apps`), and subscribe to `account_update`, `message_template_status_update`, `messages` webhooks. |
| **Authentication & Webhooks** | System User / Embedded Signup scoped access token stored encrypted in `channel_credentials`. Shared Meta `X-Hub-Signature-256` raw-body verification. |
| **Messaging Window & Templates** | Free-form session messages allowed only within **24h customer service window**. Initiating or replying outside 24h requires pre-approved **WhatsApp Message Templates** (`UTILITY`, `MARKETING`, `AUTHENTICATION`) with explicit customer opt-in (`consent_records`). |
| **Quality, Limits & Billing** | Sync phone quality rating (`GREEN`/`YELLOW`/`RED`) and messaging tier limits; surface degradation alerts in `/portal/settings/channels` and `/platform/integrations`. Note Meta per-template conversation pricing must be factored into commercial plans (`DEC-B03`). |

---

## 3. Website Live Chat (`MOD-003`, `apps/widget`)

| Dimension | Specification |
|---|---|
| **Provider & Auth** | Operix-owned embeddable JS widget (`WIDGET-001`). Uses public tenant `widgetKey` (`DB-050`) + `Origin` header check against `allowed_origins` -> issues short-lived Visitor JWT (`sub: visitorTokenId`, `tenantId`, `conversationId`). |
| **Transport & Security** | Socket.IO `/widget` namespace + HTTPS REST fallback (`API-047`–`049`). Cookie/localStorage visitor ID stored only after consent notice; strict Redis rate limits (60 req/min/visitor) and upload allowlist (`jpg,png,webp,pdf <= 5MB`). |
| **Activation Readiness** | **Ready to implement with zero third-party approval dependencies.** |

---

## 4. Bangladesh Courier Providers (`MOD-006`)

> [!IMPORTANT]
> Courier integrations depend on active merchant commercial accounts and API credentials. **Never invent undocumented endpoints.** Where a seller lacks API access or an endpoint fails, Operix provides a built-in **Manual Courier Workflow** (`MANUAL` provider code) to record consignment IDs and tracking status manually.

| Provider | Official Portal / Docs | Auth Mechanism | Verified Core Capabilities & Rules | Webhook vs Poll & Fallback |
|---|---|---|---|---|
| **Steadfast Courier** | Steadfast / Packzy Merchant Portal (`portal.packzy.com`) | Header `Api-Key` + `Secret-Key` per merchant account | Create order (`POST /api/v1/create_order`), Status by CID (`status_by_cid/{cid}`), Status by Invoice (`status_by_invoice/{invoice_id}`), Balance check (`get_balance`). Supports checking status by invoice reference to reconcile `UNKNOWN` timeouts safely! | Poll fallback + webhook if enabled on merchant account; manual fallback supported. |
| **Pathao Courier** | Pathao Merchant Panel (`merchant.pathao.com`) | OAuth2 (`client_id`, `client_secret`, merchant credentials -> Bearer access + refresh token) | Fetch stores (`/aladdin/api/v1/stores`), city/zone/area lookup, create parcel (`/aladdin/api/v1/orders`), tracking lookup. Store pickup store mapping in `courier_pickup_stores`. | Webhook (verify signature/secret header) + scheduled tracking poll (`30–60m`). |
| **RedX Courier** | RedX OpenAPI (`openapi.redx.com.bd/v1.0.0-beta`) | `API-ACCESS-TOKEN: Bearer <token>` | Parcel create, `ListAreas`, pickup store management (requires distinct physical `pickup_store_id` in `courier_pickup_stores`), tracking webhooks (`ready-for-delivery`, `delivered`, `returned`). | Webhook (`POST /webhooks/courier/redx`) + poll fallback. |
| **Paperfly** | Paperfly WINGS / Merchant API PDF (supplied by Key Account Manager) | `Username`, `Password`, `API Key` | Order submission (`merOrderRef`), tracking, cancel. **Marked `REQUIRES_COMMERCIAL_AGREEMENT` until pilot merchant obtains WINGS credentials and official PDF contract.** | Poll/manual until WINGS webhook/API credentials verified. |
| **Manual Courier** | Built-in Operix Adapter | None | Always active fallback: staff enters external courier name, consignment ID, delivery fee, and updates status timeline manually. | Manual tracking updates audited in `shipment_events`. |

### Courier Idempotency & `UNKNOWN` Reconciliation Protocol
1. Before calling `CourierProvider.createShipment()`, acquire Redis lock `lock:shipment:order:{orderId}` and check `shipments` for existing non-cancelled booking.
2. Persist `shipments` row in `PENDING_BOOKING` with unique `idempotency_key` (`order:{orderId}:attempt:{n}`).
3. If HTTP request times out or returns `5xx`, transition shipment to `UNKNOWN` (`reconciliation_required = true`) — **never automatically re-book**.
4. Enqueue `shipment.reconcile` (or allow manual click `API-098`) which queries `status_by_invoice` / provider order ref before confirming success or allowing a safe new booking.

---

## 5. Bangladesh Payment Gateways (`MOD-013` SaaS Subscriptions)

*Note: Seller COD parcel money belongs to clients (`courier_settlements`), strictly separated from Operix subscription billing (`payments`).*

| Provider | Official Docs & Auth | Integration Flow & Security |
|---|---|---|
| **SSLCommerz (Primary)** | `developer.sslcommerz.com` (V4 API: `store_id`, `store_passwd`) | Aggregates bKash, Nagad, Rocket, Visa/Mastercard. Backend `POST` session init -> redirect browser to `GatewayPageURL` -> **never trust browser redirect alone** -> listen to IPN `POST /payments/webhooks/sslcommerz` AND call **SSLCommerz Order Validation API** (`val_id`) server-to-server verifying `status IN ('VALID','VALIDATED')`, `tran_id`, and exact `amount_minor`. |
| **bKash Tokenized Checkout (Optional Direct)** | `developer.bka.sh` (`app_key`, `app_secret`, `username`, `password`) | `token/grant` -> `tokenized/checkout/create` -> callback -> server-side `tokenized/checkout/execute` + `query` reconciliation. |
| **Nagad Merchant API (Optional Direct)** | Provided upon merchant onboarding | RSA asymmetric encryption/signature (`sensitiveData` + merchant private key) + **static egress IP whitelisting** required on backend worker/API NAT. |
| **Manual Bank / MFS** | Built-in | Client uploads transfer screenshot/TxID (`proof_object_key` in R2); Finance Manager verifies and reconciles (`API-130`). **Ready on day 1.** |

---

## 6. Email, BTRC A2P SMS, AI Providers & Object Storage

- **Email (`notifications`):** Postmark / Amazon SES / Resend with verified `SPF`, `DKIM`, `DMARC` on `operixbd.com`; omit customer phone/address/invoice amounts from email subject/preview.
- **SMS (`notifications`, Bangladesh BTRC A2P):** Routed strictly via BTRC-approved aggregator. **Blocked behind `sms_enabled` feature flag (`MOD-020`)** until Operix registers trade license + Masking Sender ID (for transactional OTP/alerts) and enforces PDPA 2026 consent + non-masking promotional quiet hours (no URL shorteners/prohibited content).
- **AI Provider (`automation`):** Provider-agnostic `AiProvider` adapter (Gemini / OpenAI). Tenant opt-in (`ai_enabled = false` default), PII redactor strips phone numbers & street addresses before prompt dispatch, logs model/prompt version in `ai_prompt_logs`, and falls back seamlessly to manual inbox if provider errors/times out.
- **Object Storage:** Cloudflare R2 (S3 SDK v3) in private bucket only (`ADR-015`). Keys structured `tenants/{tenantId}/{entity}/{uuid}`. Upload and download exclusively via 5–15 min signed URLs plus MIME + magic-byte validation (`file-type`).
