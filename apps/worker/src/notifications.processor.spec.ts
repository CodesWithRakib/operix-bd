import { describe, expect, it, vi } from 'vitest';
import { NotificationsProcessor } from './notifications.processor.js';

describe('Phase 13 & 19 Notifications Worker Unit Spec', () => {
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

  it('catches SMTP errors during worker email delivery and records FAILED without crashing worker', async () => {
    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://operix_app:operix_dev_pass@127.0.0.1:5435/operix_bd_test';

    try {
      const processor = new NotificationsProcessor();
      processor.setMailSenderForTest(vi.fn().mockRejectedValue(new Error('SMTP connection timeout')));

      const insertedStatuses: string[] = [];
      Reflect.set(processor, 'resolveRenderedTemplate', vi.fn().mockResolvedValue({
        subject: 'Order #OPX-88',
        body: 'Order created',
        htmlBody: '<p>Order created</p>',
      }));
      Reflect.set(
        processor,
        'insertDeliveryRecord',
        vi.fn(async (input: { status: string }) => {
          insertedStatuses.push(input.status);
        }),
      );

      const res = await processor.processJob({
        id: 'job-mail-fail',
        name: 'notify.email',
        data: {
          payload: {
            notificationId: 'notif-uuid-1',
            tenantId: 't-1',
            recipientUserId: 'u-1',
            recipientEmail: 'ops@local.operixbd.com',
            channel: 'EMAIL',
            eventKey: 'order_created',
            locale: 'en',
            vars: { orderNumber: 'OPX-88' },
          },
        },
      } as never);

      expect(res.handled).toBe(true);
      expect(res.note).toBe('email:failed-logged');
      expect(insertedStatuses).toEqual(['FAILED']);
      await processor.onModuleDestroy();
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
      else delete process.env.DATABASE_URL;
    }
  });
});
