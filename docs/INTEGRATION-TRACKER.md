# Third-Party Integration Readiness Tracker

**Purpose:** Prevent premature claims that external integrations are production-ready when credentials, business verification, App Review, or commercial agreements are still pending.

| Integration | Provider / Tech | Phase | Current Engineering & Business Status | External Prerequisites | Fallback Strategy |
|---|---|---|---|---|---|
| **Website Live Chat** | Operix `apps/widget` + Socket.IO | `PHASE-08` | `READY_TO_IMPLEMENT` | None (self-hosted) | N/A (always available) |
| **Object Storage** | Cloudflare R2 (MinIO local) | `PHASE-06` | `READY_TO_IMPLEMENT` (`REQUIRES_CREDENTIALS` in staging/prod) | Cloudflare account + R2 API key | Local MinIO in dev/CI |
| **Email Delivery** | SES / Postmark / Resend | `PHASE-19` | `READY_TO_IMPLEMENT` (`REQUIRES_CREDENTIALS`) | Verified domain DNS (`SPF`/`DKIM`/`DMARC`) | In-app notifications |
| **Manual Courier & Manual MFS Billing** | Built-in Operix workflows | `PHASE-11` / `16` | `READY_TO_IMPLEMENT` | None | Primary continuity fallback |
| **Facebook Messenger** | Meta Graph API v26.0 | `PHASE-07` | `REQUIRES_PROVIDER_APPROVAL` | Meta Business Verification + App Review (`pages_messaging`, `HUMAN_AGENT`) | Dev Mode test accounts in `PHASE-07`; manual order entry |
| **Instagram Messaging** | Meta Instagram Messaging API | `PHASE-07` | `REQUIRES_PROVIDER_APPROVAL` | Seller IG Professional account linked to FB Page + App Review (`instagram_manage_messages`) | Dev Mode test accounts in `PHASE-07` |
| **WhatsApp Cloud API** | Meta WhatsApp Business Platform | `PHASE-07` | `REQUIRES_PROVIDER_APPROVAL` | Meta Tech Provider / Embedded Signup + WABA + approved templates | Sandbox test number in `PHASE-07` |
| **Steadfast Courier** | Packzy API v1 | `PHASE-11` | `REQUIRES_CREDENTIALS` | Pilot merchant Steadfast account + `Api-Key` / `Secret-Key` | Built-in Manual Courier booking |
| **Pathao Courier** | Pathao Merchant API | `PHASE-11` | `REQUIRES_CREDENTIALS` | Pilot merchant Pathao OAuth2 credentials + pickup store ID | Built-in Manual Courier booking |
| **RedX Courier** | RedX OpenAPI v1.0.0 | `PHASE-11` | `REQUIRES_CREDENTIALS` | Merchant Bearer token + physical `pickup_store_id` | Built-in Manual Courier booking |
| **Paperfly Courier** | Paperfly WINGS API | `PHASE-11` | `REQUIRES_COMMERCIAL_AGREEMENT` | Merchant onboarding + official WINGS PDF specification & credentials | Built-in Manual Courier booking |
| **SSLCommerz (SaaS Billing)** | SSLCommerz V4 API | `PHASE-16` | `REQUIRES_COMMERCIAL_AGREEMENT` (`Sandbox READY`) | Trade license, bank settlement account, SSLCommerz KYC (`Sandbox` open immediately) | Manual bKash/Nagad/Bank proof reconciliation |
| **Direct bKash / Nagad** | bKash Tokenized / Nagad PG | `PHASE-16` | `FUTURE_PHASE` / Optional | Merchant agreement + Nagad static IP whitelisting | SSLCommerz aggregator + Manual MFS |
| **BTRC A2P SMS** | BD Aggregator (Masking/Non-Masking) | `PHASE-19` | `REQUIRES_PROVIDER_APPROVAL` | BTRC Sender ID registration + trade license + PDPA opt-in templates | Email + WhatsApp + In-app alerts |
| **AI Assistance** | Gemini / OpenAI Adapter | `PHASE-12` | `REQUIRES_CREDENTIALS` | API key + tenant DPA/opt-in (`ai_enabled=true`) | Manual agent reply & saved replies |
