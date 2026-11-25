import { describe, expect, it } from 'vitest';
import { NestFactory } from '@nestjs/core';
import { WorkerHeartbeatService, WorkerModule } from './worker.module.js';

describe('Operix Worker Foundation', () => {
  it('bootstraps standalone NestJS worker context cleanly', async () => {
    const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    const svc = ctx.get(WorkerHeartbeatService);
    expect(svc.isHealthy()).toBe(true);
    await ctx.close();
    expect(svc.isHealthy()).toBe(false);
  });
});
