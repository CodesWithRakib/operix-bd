import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { QaSamplingProcessor, type QaSamplingJobData } from './qa-sampling.processor.js';
import { SlaMonitorProcessor, type SlaMonitorJobData } from './sla-monitor.processor.js';

describe('Phase 14 Worker Processors — SlaMonitor & QaSampling', () => {
  it('handles sla.monitor_sweep safely when offline/test without active pool', async () => {
    const prevUrl = process.env.DATABASE_URL;
    Reflect.deleteProperty(process.env, 'DATABASE_URL');
    const processor = new SlaMonitorProcessor();
    const res = await processor.processJob({
      id: 'job-sla-1',
      name: 'sla.monitor_sweep',
      data: { triggeredBy: 'unit-test' },
    } as unknown as Job<SlaMonitorJobData>);
    expect(res).toEqual({
      warningsEmitted: 0,
      breachesEmitted: 0,
      expiredApprovals: 0,
      autoClosedTickets: 0,
    });
    await processor.onModuleDestroy();
    if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
  });

  it('handles qa.sampling_sweep safely without throwing', async () => {
    const prevUrl = process.env.DATABASE_URL;
    Reflect.deleteProperty(process.env, 'DATABASE_URL');
    const processor = new QaSamplingProcessor();
    const res = await processor.processJob({
      id: 'job-qa-1',
      name: 'qa.sampling_sweep',
      data: { limit: 10 },
    } as unknown as Job<QaSamplingJobData>);
    expect(res).toEqual({ sampledCandidates: 0 });
    await processor.onModuleDestroy();
    if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
  });

  it('expires pending approvals and auto-closes resolved tickets past 7 days even when no SLA events are active', async () => {
    const prevUrl = process.env.DATABASE_URL;
    Reflect.deleteProperty(process.env, 'DATABASE_URL');
    const processor = new SlaMonitorProcessor();
    const queries: string[] = [];

    const mockClient = {
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('UPDATE client_approvals')) {
          return { rows: [{ id: 'app-1' }, { id: 'app-2' }], rowCount: 2 };
        }
        if (sql.includes('UPDATE support_tickets')) {
          return { rows: [{ id: 'tkt-1' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined,
    };

    (processor as unknown as { pool: { connect: () => Promise<typeof mockClient> } }).pool = {
      connect: async () => mockClient,
    };

    const res = await processor.sweepActiveClocks(new Date('2026-11-26T10:00:00Z'));
    expect(res).toEqual({
      warningsEmitted: 0,
      breachesEmitted: 0,
      expiredApprovals: 2,
      autoClosedTickets: 1,
    });
    expect(queries.some((q) => q.includes('UPDATE client_approvals'))).toBe(true);
    expect(queries.some((q) => q.includes('UPDATE support_tickets'))).toBe(true);
    expect(queries.some((q) => q.includes('AUTO_CLOSED'))).toBe(true);
    if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
  });
});
