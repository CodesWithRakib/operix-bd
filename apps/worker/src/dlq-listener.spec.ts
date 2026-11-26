import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { DlqListenerService, redactSecrets } from './common/dlq-listener.service.js';

describe('Phase 18 Worker DLQ Listener & Secret Redaction (TEST-127)', () => {
  it('recursively redacts sensitive tokens and secrets in sanitized DLQ payloads', () => {
    const out = redactSecrets({
      tenantId: '11111111-1111-4111-8111-111111111111',
      accessToken: 'super-secret-token',
      nested: {
        password: 'Password123!',
        apiKey: 'rk_live_1234',
        safeOrderNumber: 'OPX-2026-000101',
      },
    }) as Record<string, unknown>;

    expect(out.accessToken).toBe('[REDACTED]');
    expect((out.nested as Record<string, unknown>).password).toBe('[REDACTED]');
    expect((out.nested as Record<string, unknown>).apiKey).toBe('[REDACTED]');
    expect((out.nested as Record<string, unknown>).safeOrderNumber).toBe('OPX-2026-000101');
  });

  it('ignores non-terminal retry failures and persists DEAD_LETTERED record once attemptsMade >= maxAttempts (TEST-127)', async () => {
    const listener = new DlqListenerService();
    const queries: Array<{ sql: string; params?: unknown[] }> = [];

    const mockClient = {
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined,
    };

    (listener as unknown as { pool: { connect: () => Promise<typeof mockClient> } }).pool = {
      connect: async () => mockClient,
    };

    const nonTerminalJob = {
      id: 'job-1',
      name: 'courier.book',
      attemptsMade: 1,
      opts: { attempts: 3 },
      data: { tenantId: '11111111-1111-4111-8111-111111111111', orderId: 'ord-1' },
    } as unknown as Job;

    const ignored = await listener.handleWorkerFailed('courier-booking', nonTerminalJob, new Error('Timeout'));
    expect(ignored).toBe(false);
    expect(queries.length).toBe(0);

    const terminalJob = {
      id: 'job-2',
      name: 'courier.book',
      attemptsMade: 3,
      opts: { attempts: 3 },
      data: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        orderId: 'ord-1',
        webhookSecret: 'secret-value',
      },
    } as unknown as Job;

    const persisted = await listener.handleWorkerFailed(
      'courier-booking',
      terminalJob,
      new Error('Steadfast 502 Bad Gateway'),
    );
    expect(persisted).toBe(true);
    const insertCall = queries.find((q) => q.sql.includes('INSERT INTO job_failures'));
    expect(insertCall).toBeDefined();
    expect(insertCall!.params![0]).toBe('courier-booking');
    expect(insertCall!.params![1]).toBe('job-2');
    expect(insertCall!.params![4]).toContain('[REDACTED]');
    expect(insertCall!.params![4]).not.toContain('secret-value');
    expect(insertCall!.params![6]).toBe(3);
  });
});
