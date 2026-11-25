# 06 — API Contracts Summary

**Canonical Protocol Rules:** [API-STANDARDS.md](file:///C:/Sofof_tech_2026/operix-bd/docs/API-STANDARDS.md)  
**Complete Endpoint Catalogue (`API-001`–`API-148`):** [API-CATALOGUE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/API-CATALOGUE.md)

---

## 1. Base Conventions

- **Base Path:** `/api/v1`
- **Validation:** Shared `@operix/contracts` Zod schemas enforced via `nestjs-zod` (`ADR-011`).
- **Money Rule:** Integer minor units (`BDT poysha`, `100 poysha = 1.00 BDT`). Example: BDT 70.00 delivery charge = `7000`.
- **Auth:** HttpOnly cookies (`operix_access`, `operix_refresh`) + `X-CSRF-Token` for browsers; `Authorization: Bearer` for API/widget clients.
- **Tenant Isolation:** `X-Tenant-Id` validated against authenticated memberships/staff assignments (`05-PERMISSIONS-RBAC.md`); never read `tenantId` from request body for authorization.

---

## 2. Sample Reference Contracts

### Create Order (`API-079`: `POST /api/v1/orders`)
```http
POST /api/v1/orders HTTP/1.1
X-Tenant-Id: 019363f2-0000-7000-8000-000000000010
Idempotency-Key: 9b8f0d7e-unique-operation-key
X-CSRF-Token: <csrf-token>
Content-Type: application/json
```

```json
{
  "customerId": "019363f2-0000-7000-8000-000000000020",
  "sourceConversationId": "019363f2-0000-7000-8000-000000000030",
  "paymentMethod": "COD",
  "items": [
    {
      "productVariantId": "019363f2-0000-7000-8000-000000000040",
      "quantity": 2
    }
  ],
  "shippingAddress": {
    "recipientName": "Tasnim Rahman",
    "phone": "01712345678",
    "district": "Dhaka",
    "area": "Mirpur-10",
    "addressLine": "House 14, Road 3, Block B"
  },
  "discountMinor": 0,
  "deliveryFeeMinor": 7000,
  "notes": "Call before delivery"
}
```
> *Note: `deliveryFeeMinor: 7000` equals **BDT 70.00** (fixes audit error `AUD-C02`).*

### Send Inbox Message (`API-063`: `POST /api/v1/conversations/:conversationId/messages`)
```json
{
  "type": "TEXT",
  "text": "আপনার অর্ডারটি নিশ্চিত করার জন্য ধন্যবাদ।",
  "replyToMessageId": null
}
```
Response (`202 Accepted` / `201 Created`):
```json
{
  "success": true,
  "data": {
    "messageId": "019363f2-0000-7000-8000-000000000050",
    "deliveryStatus": "QUEUED",
    "providerMessageId": null
  },
  "meta": {
    "requestId": "019363f2-0000-7000-8000-000000000099",
    "timestamp": "2026-11-25T07:30:00.000Z"
  }
}
```

### Inbound Provider Webhook (`API-046`: `POST /api/v1/webhooks/:provider/events`)
1. Capture unparsed raw `Buffer` before JSON parsing.
2. Verify cryptographic signature (`X-Hub-Signature-256` HMAC-SHA256 for Meta/WhatsApp).
3. Persist sanitized payload in `webhook_events` and deduplicate via `(provider, external_event_id)`.
4. Acknowledge `200 OK` promptly (`< 1s`) and enqueue `webhook-ingestion` BullMQ job.
5. Worker resolves `tenant_id` solely from `channel_connections.external_account_id`, normalizes event, and updates state + emits Socket.IO realtime broadcast.
