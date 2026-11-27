import { describe, expect, it, vi } from 'vitest';
import { normalizeBdMsisdn, parseSmsTrapNumbers, sendBulkSmsBd, type SmsGatewayConfig } from './sms-gateway.js';

const baseConfig: SmsGatewayConfig = {
  url: 'https://gateway.test/api/smsapi',
  apiKey: 'test-key',
  senderId: '8800000000000',
  timeoutMs: 5000,
  safeMode: false,
  trapNumbers: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('normalizeBdMsisdn', () => {
  it.each([
    ['01712345678', '8801712345678'],
    ['+8801712345678', '8801712345678'],
    ['8801712345678', '8801712345678'],
    ['1712345678', '8801712345678'],
    ['017-1234-5678', '8801712345678'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeBdMsisdn(input)).toBe(expected);
  });

  it.each(['', '0171234567', '01212345678', '+14155550100', null, undefined])('rejects %s', (input) => {
    expect(normalizeBdMsisdn(input)).toBeNull();
  });
});

describe('parseSmsTrapNumbers', () => {
  it('normalizes and drops invalid entries', () => {
    expect(parseSmsTrapNumbers('01712345678, bad ,8801812345678')).toEqual(['8801712345678', '8801812345678']);
    expect(parseSmsTrapNumbers(undefined)).toEqual([]);
  });
});

describe('sendBulkSmsBd', () => {
  it('sends form-encoded request and reports SENT on response_code 202', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ response_code: 202, message_id: 991 }));
    const res = await sendBulkSmsBd(baseConfig, { to: '01712345678', message: 'Hello' }, fetchMock);

    expect(res).toEqual({ outcome: 'SENT', providerMessageId: '991', errorMessage: null });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(baseConfig.url);
    const body = init.body as URLSearchParams;
    expect(body.get('number')).toBe('8801712345678');
    expect(body.get('senderid')).toBe(baseConfig.senderId);
    expect(body.get('api_key')).toBe('test-key');
    expect(body.get('message')).toBe('Hello');
  });

  it('treats HTTP 200 with an error code as FAILED', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ response_code: 1032, error_message: 'ip' }));
    const res = await sendBulkSmsBd(baseConfig, { to: '01712345678', message: 'x' }, fetchMock);
    expect(res.outcome).toBe('FAILED');
    expect(res.errorMessage).toContain('1032');
    expect(res.errorMessage).toContain('IP not whitelisted');
  });

  it('reports FAILED on non-2xx HTTP status', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('down', { status: 503 }));
    const res = await sendBulkSmsBd(baseConfig, { to: '01712345678', message: 'x' }, fetchMock);
    expect(res).toMatchObject({ outcome: 'FAILED', errorMessage: 'SMS gateway HTTP 503' });
  });

  it('reports FAILED when fetch throws', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('timeout'));
    const res = await sendBulkSmsBd(baseConfig, { to: '01712345678', message: 'x' }, fetchMock);
    expect(res).toMatchObject({ outcome: 'FAILED', errorMessage: 'timeout' });
  });

  it('rejects invalid numbers without calling the gateway', async () => {
    const fetchMock = vi.fn();
    const res = await sendBulkSmsBd(baseConfig, { to: '12345', message: 'x' }, fetchMock);
    expect(res.outcome).toBe('FAILED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('safe mode skips non-trap numbers and sends to trap numbers', async () => {
    const config = { ...baseConfig, safeMode: true, trapNumbers: ['8801712345678'] };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ response_code: 202 }));

    const skipped = await sendBulkSmsBd(config, { to: '01812345678', message: 'x' }, fetchMock);
    expect(skipped.outcome).toBe('SKIPPED');
    expect(fetchMock).not.toHaveBeenCalled();

    const sent = await sendBulkSmsBd(config, { to: '01712345678', message: 'x' }, fetchMock);
    expect(sent.outcome).toBe('SENT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
