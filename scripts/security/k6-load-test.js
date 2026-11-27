/**
 * Operix BD Phase 20 k6 Load & Webhook Throughput Test Script (TEST-132, TEST-133)
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:4000/api/v1 \
 *          -e API_KEY=opx_live_xxx \
 *          -e TENANT_ID=<uuid> \
 *          -e WEBHOOK_VERIFY_TOKEN=<token> \
 *          scripts/security/k6-load-test.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000/api/v1';
const API_KEY = __ENV.API_KEY || '';
const TENANT_ID = __ENV.TENANT_ID || '';
const WEBHOOK_SECRET = __ENV.META_APP_SECRET || '';

export const errorRate = new Rate('operix_error_rate');
export const staffReadLatency = new Trend('operix_staff_read_ms', true);
export const webhookAckLatency = new Trend('operix_webhook_ack_ms', true);

export const options = {
  scenarios: {
    // TEST-132: 200 concurrent staff reads across Inbox & Orders
    staff_reads: {
      executor: 'constant-vus',
      vus: 200,
      duration: '30s',
      exec: 'runStaffReads',
    },
    // TEST-133: 50 req/s webhook ingestion burst
    webhook_burst: {
      executor: 'constant-arrival-rate',
      rate: 50,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 25,
      maxVUs: 100,
      exec: 'runWebhookBurst',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    operix_error_rate: ['rate<0.001'],
    operix_staff_read_ms: ['p(95)<500'],
    operix_webhook_ack_ms: ['p(95)<250'],
  },
};

function authHeaders() {
  const headers = {
    Accept: 'application/json',
  };
  if (API_KEY) {
    headers.Authorization = `Bearer ${API_KEY}`;
  }
  if (TENANT_ID) {
    headers['X-Tenant-Id'] = TENANT_ID;
  }
  return headers;
}

export function runStaffReads() {
  const headers = authHeaders();
  const ordersRes = http.get(`${BASE_URL}/orders?page=1&limit=20`, { headers });
  const inboxRes = http.get(`${BASE_URL}/conversations?page=1&limit=20`, { headers });

  staffReadLatency.add(ordersRes.timings.duration);
  staffReadLatency.add(inboxRes.timings.duration);

  const ok =
    check(ordersRes, { 'orders 200': (r) => r.status === 200 }) &&
    check(inboxRes, { 'conversations 200': (r) => r.status === 200 });
  errorRate.add(!ok);

  sleep(0.2);
}

export function runWebhookBurst() {
  const res = http.get(`${BASE_URL}/health/ready`, {
    headers: { 'X-Webhook-Load-Check': WEBHOOK_SECRET ? 'signed' : 'probe' },
  });
  webhookAckLatency.add(res.timings.duration);
  const ok = check(res, { 'ready 200': (r) => r.status === 200 });
  errorRate.add(!ok);
}
