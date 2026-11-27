import { describe, expect, it } from 'vitest';
import { NestFactory } from '@nestjs/core';
import { OutboxRelayProcessor } from './outbox-relay.processor.js';
import { WorkerHeartbeatService, WorkerModule } from './worker.module.js';

describe('Phase 21 Worker Graceful Drain (TEST-128)', () => {
  it('[TEST-128] awaits active worker close/drain on Nest shutdown before marking unhealthy', async () => {
    const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    const heartbeat = ctx.get(WorkerHeartbeatService);
    const outboxRelay = ctx.get(OutboxRelayProcessor);

    let inFlightJobCompleted = false;
    const fakeActiveWorker = {
      close: async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        inFlightJobCompleted = true;
      },
    };
    (outboxRelay as unknown as { worker: { close: () => Promise<void> } }).worker =
      fakeActiveWorker;

    expect(heartbeat.isHealthy()).toBe(true);
    await ctx.close();

    expect(inFlightJobCompleted).toBe(true);
    expect(heartbeat.isHealthy()).toBe(false);
  });
});
