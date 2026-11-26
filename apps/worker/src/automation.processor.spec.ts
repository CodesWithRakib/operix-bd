import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { AutomationProcessor, type AutomationExecutionJobData } from './automation.processor.js';

describe('AutomationProcessor Unit Tests (TEST-091 Worker)', () => {
  it('aborts jobs exceeding max depth = 5 cleanly and handles regular tasks', async () => {
    const processor = new AutomationProcessor();

    const blocked = await processor.processJob({
      id: 'job-loop',
      name: 'automation.action.create_followup',
      data: { tenantId: 't-1', depth: 6 },
    } as Job<AutomationExecutionJobData>);
    expect(blocked.handled).toBe(false);
    expect(blocked.note).toBe('LOOP_GUARD_ABORT');

    const ok = await processor.processJob({
      id: 'job-ok',
      name: 'automation.action.create_followup',
      data: { tenantId: 't-1', depth: 2 },
    } as Job<AutomationExecutionJobData>);
    expect(ok.handled).toBe(true);

    await processor.onModuleDestroy();
  });
});
