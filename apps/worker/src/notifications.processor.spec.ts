import { describe, expect, it } from 'vitest';
import { NotificationsProcessor } from './notifications.processor.js';

describe('Phase 13 Notifications Worker Unit Spec', () => {
  it('handles workforce notification dispatch events cleanly', async () => {
    const processor = new NotificationsProcessor();
    const res = await processor.processJob({
      id: 'notif-1',
      name: 'tasks.assigned',
      data: {
        taskId: 'task-123',
        recipientUserId: 'user-456',
      },
    } as never);

    expect(res.handled).toBe(true);
    expect(res.note).toBe('tasks.assigned');
    await processor.onModuleDestroy();
  });
});
