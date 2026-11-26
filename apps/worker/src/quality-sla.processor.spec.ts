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
    expect(res).toEqual({ warningsEmitted: 0, breachesEmitted: 0 });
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
});
