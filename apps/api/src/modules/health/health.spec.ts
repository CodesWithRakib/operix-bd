import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module.js';
import { configureApiApp } from '../../bootstrap.js';

describe('Operix API Foundation (Health & Envelopes)', () => {
  let app: INestApplication;
  let baseUrl = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    configureApiApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
  }, 25000);

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health/live returns standard success envelope and echoes X-Request-Id', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health/live`, {
      headers: { 'x-request-id': 'test-req-123' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBe('test-req-123');

    const json = (await res.json()) as {
      success: boolean;
      data: { status: string; service: string };
      meta: { requestId: string };
    };
    expect(json.success).toBe(true);
    expect(json.data.status).toBe('ok');
    expect(json.data.service).toBe('operix-api');
    expect(json.meta.requestId).toBe('test-req-123');
  });

  it('POST /api/v1/health/echo-validate returns standardized VALIDATION_ERROR envelope on invalid input', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health/echo-validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'test-val-1' },
      body: JSON.stringify({ message: 'x' }),
    });
    expect(res.status).toBe(422);

    const json = (await res.json()) as {
      success: boolean;
      error: { code: string; details?: { fieldErrors?: Record<string, string[]> }; requestId: string };
    };
    expect(json.success).toBe(false);
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.requestId).toBe('test-val-1');
    expect(json.error.details?.fieldErrors?.message?.length).toBeGreaterThan(0);
  });
});
