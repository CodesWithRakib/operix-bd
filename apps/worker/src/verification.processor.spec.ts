import { REALTIME_EVENTS } from '@operix/contracts';
import { describe, expect, it, vi } from 'vitest';
import { VerificationProcessor } from './verification.processor.js';

describe('Phase 10 Worker VerificationProcessor', () => {
  it('idempotently inserts verification_tasks for orders.created events', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const mockClient = {
      query: vi.fn(async (sqlText: string, params?: unknown[]) => {
        queries.push({ sql: sqlText, params });
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const processor = new VerificationProcessor() as unknown as {
      pool: { connect: () => Promise<typeof mockClient> };
      processJob: VerificationProcessor['processJob'];
    };
    processor.pool = { connect: async () => mockClient };

    const ok = await processor.processJob('orders.created', {
      payload: {
        tenantId: 't-1',
        orderId: 'ord-1',
        status: 'PENDING_VERIFICATION',
      },
    });

    expect(ok).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO verification_tasks'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('ON CONFLICT (order_id) DO NOTHING'))).toBe(true);
  });

  it('marks PENDING callback schedule TRIGGERED and emits realtime reminder event', async () => {
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const mockClient = {
      query: vi.fn(async (sqlText: string) => {
        if (sqlText.includes('FROM callback_schedules')) {
          return {
            rows: [
              {
                schedule_id: 'cb-1',
                tenant_id: 't-1',
                task_id: 'vt-1',
                task_status: 'CALLBACK_SCHEDULED',
                assigned_user_id: 'usr-1',
                order_id: 'ord-1',
                order_number: 'OPX-2026-000010',
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const mockEmitter = {
      to: vi.fn(() => ({
        emit: vi.fn((event: string, payload: unknown) => {
          emitted.push({ event, payload });
        }),
      })),
    };

    const processor = new VerificationProcessor() as unknown as {
      pool: { connect: () => Promise<typeof mockClient> };
      emitter: typeof mockEmitter;
      processJob: VerificationProcessor['processJob'];
    };
    processor.pool = { connect: async () => mockClient };
    processor.emitter = mockEmitter;

    const triggered = await processor.processJob('verification.callback_due', {
      scheduleId: 'cb-1',
    });

    expect(triggered).toBe(true);
    expect(emitted.some((e) => e.event === REALTIME_EVENTS.VERIFICATION_CALLBACK_DUE)).toBe(true);
    expect(emitted.some((e) => e.event === REALTIME_EVENTS.VERIFICATION_TASK_UPDATED)).toBe(true);
  });
});
