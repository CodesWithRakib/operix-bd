import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { assertPiiSafePreview, type NotificationChannel } from '@operix/contracts';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';

export interface SeededPhase19Result {
  templatesUpserted: number;
  sampleNotificationsInserted: number;
}

interface DefaultTemplateSeed {
  eventKey: string;
  channel: NotificationChannel;
  locale: 'en' | 'bn';
  subject: string | null;
  bodyTemplate: string;
}

const DEFAULT_TEMPLATES: readonly DefaultTemplateSeed[] = [
  // 1. invite
  {
    eventKey: 'invite',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Workspace Invitation Ready',
    bodyTemplate: 'You have been invited as {{roleName}} on Operix BD.',
  },
  {
    eventKey: 'invite',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'ওয়ার্কস্পেস আমন্ত্রণ প্রস্তুত',
    bodyTemplate: 'অপেরিক্স বিডিতে আপনাকে {{roleName}} হিসেবে আমন্ত্রণ জানানো হয়েছে।',
  },
  {
    eventKey: 'invite',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'You are invited to Operix BD ({{roleName}})',
    bodyTemplate:
      '<p>Hello,</p><p>You have been invited as <strong>{{roleName}}</strong>. Use your onboarding link to activate your account.</p>',
  },
  {
    eventKey: 'invite',
    channel: 'EMAIL',
    locale: 'bn',
    subject: 'অপেরিক্স বিডিতে আমন্ত্রণ ({{roleName}})',
    bodyTemplate:
      '<p>স্বাগতম,</p><p>আপনাকে <strong>{{roleName}}</strong> হিসেবে আমন্ত্রণ জানানো হয়েছে। অ্যাকাউন্ট সক্রিয় করতে আমন্ত্রণ লিংকটি ব্যবহার করুন।</p>',
  },

  // 2. order_created
  {
    eventKey: 'order_created',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Order #{{orderNumber}} requires review',
    bodyTemplate: 'New order #{{orderNumber}} is queued for workflow processing.',
  },
  {
    eventKey: 'order_created',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'নতুন অর্ডার #{{orderNumber}} তৈরি হয়েছে',
    bodyTemplate: 'অর্ডার #{{orderNumber}} অপারেশনস প্রসেসিংয়ের জন্য প্রস্তুত।',
  },
  {
    eventKey: 'order_created',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Order #{{orderNumber}} requires attention',
    bodyTemplate:
      '<p>Order <strong>#{{orderNumber}}</strong> has been created and is awaiting verification or fulfillment.</p>',
  },
  {
    eventKey: 'order_created',
    channel: 'EMAIL',
    locale: 'bn',
    subject: 'অর্ডার #{{orderNumber}} যাচাইয়ের জন্য প্রস্তুত',
    bodyTemplate:
      '<p>নতুন অর্ডার <strong>#{{orderNumber}}</strong> তৈরি হয়েছে এবং যাচাই/প্রসেসিংয়ের অপেক্ষায় আছে।</p>',
  },
  {
    eventKey: 'order_created',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'New Order #{{orderNumber}}',
    bodyTemplate: 'Order #{{orderNumber}} is ready in the operations queue.',
  },
  {
    eventKey: 'order_created',
    channel: 'WEB_PUSH',
    locale: 'bn',
    subject: 'নতুন অর্ডার #{{orderNumber}}',
    bodyTemplate: 'অর্ডার #{{orderNumber}} অপারেশনস কিউতে যুক্ত হয়েছে।',
  },
  {
    eventKey: 'order_created',
    channel: 'SMS',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Operix BD: Order #{{orderNumber}} registered for verification.',
  },
  {
    eventKey: 'order_created',
    channel: 'WHATSAPP',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order #{{orderNumber}} confirmed on Operix BD operations portal.',
  },

  // 3. cod_callback_due
  {
    eventKey: 'cod_callback_due',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'COD Callback Due: #{{orderNumber}}',
    bodyTemplate: 'Scheduled verification callback is due for order #{{orderNumber}}.',
  },
  {
    eventKey: 'cod_callback_due',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'COD কলব্যাক সময় হয়েছে: #{{orderNumber}}',
    bodyTemplate: 'অর্ডার #{{orderNumber}}-এর নির্ধারিত COD কলব্যাক সময় হয়েছে।',
  },
  {
    eventKey: 'cod_callback_due',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'COD Callback Reminder: Order #{{orderNumber}}',
    bodyTemplate: '<p>Please complete the scheduled COD verification call for order <strong>#{{orderNumber}}</strong>.</p>',
  },
  {
    eventKey: 'cod_callback_due',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'COD Callback Due',
    bodyTemplate: 'Scheduled COD callback due for order #{{orderNumber}}.',
  },

  // 4. sla_warning
  {
    eventKey: 'sla_warning',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'SLA Warning: {{entityLabel}}',
    bodyTemplate: 'SLA target {{elapsedPct}}% elapsed for {{entityLabel}}. Immediate action advised.',
  },
  {
    eventKey: 'sla_warning',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'SLA সতর্কতা: {{entityLabel}}',
    bodyTemplate: '{{entityLabel}}-এর জন্য SLA সময়ের {{elapsedPct}}% অতিক্রান্ত হয়েছে। দ্রুত পদক্ষেপ নিন।',
  },
  {
    eventKey: 'sla_warning',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'SLA Warning Notice: {{entityLabel}}',
    bodyTemplate: '<p><strong>SLA Warning:</strong> {{entityLabel}} has reached {{elapsedPct}}% of its SLA window.</p>',
  },
  {
    eventKey: 'sla_warning',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'SLA Warning',
    bodyTemplate: 'Urgent attention needed for {{entityLabel}}.',
  },

  // 5. invoice_issued
  {
    eventKey: 'invoice_issued',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Invoice {{invoiceNumber}} Issued',
    bodyTemplate: 'Subscription invoice {{invoiceNumber}} is ready for review and payment.',
  },
  {
    eventKey: 'invoice_issued',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'ইনভয়েস {{invoiceNumber}} ইস্যু হয়েছে',
    bodyTemplate: 'সাবস্ক্রিপশন ইনভয়েস {{invoiceNumber}} পর্যালোচনা ও পেমেন্টের জন্য প্রস্তুত।',
  },
  {
    eventKey: 'invoice_issued',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Operix BD Invoice {{invoiceNumber}} Ready',
    bodyTemplate: '<p>Your Operix BD invoice <strong>{{invoiceNumber}}</strong> has been issued. Sign in to the portal to review or pay.</p>',
  },
  {
    eventKey: 'invoice_issued',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'New Invoice Issued',
    bodyTemplate: 'Invoice {{invoiceNumber}} is ready in your billing portal.',
  },

  // 6. export_ready
  {
    eventKey: 'export_ready',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Report Export Ready: {{reportKey}}',
    bodyTemplate: 'Your {{format}} export ({{reportKey}}) is ready for secure download.',
  },
  {
    eventKey: 'export_ready',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'রিপোর্ট এক্সপোর্ট প্রস্তুত: {{reportKey}}',
    bodyTemplate: 'আপনার {{format}} রিপোর্ট ({{reportKey}}) ডাউনলোডের জন্য প্রস্তুত।',
  },
  {
    eventKey: 'export_ready',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Your Operix BD Export ({{reportKey}}) is Ready',
    bodyTemplate: '<p>Your requested <strong>{{format}}</strong> export for <strong>{{reportKey}}</strong> is ready in Reports.</p>',
  },
  {
    eventKey: 'export_ready',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'Export Ready',
    bodyTemplate: 'Report {{reportKey}} ({{format}}) download link is ready.',
  },

  // 7. ticket_reply
  {
    eventKey: 'ticket_reply',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Update on Support Ticket {{ticketNumber}}',
    bodyTemplate: 'A new reply was posted on support ticket {{ticketNumber}}: {{subject}}.',
  },
  {
    eventKey: 'ticket_reply',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'সাপোর্ট টিকিট {{ticketNumber}} আপডেট',
    bodyTemplate: 'সাপোর্ট টিকিট {{ticketNumber}}-এ নতুন উত্তর যুক্ত হয়েছে: {{subject}}।',
  },
  {
    eventKey: 'ticket_reply',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Reply on Ticket {{ticketNumber}}',
    bodyTemplate: '<p>There is a new update on support ticket <strong>{{ticketNumber}}</strong> ({{subject}}).</p>',
  },
  {
    eventKey: 'ticket_reply',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'Support Ticket Update',
    bodyTemplate: 'Ticket {{ticketNumber}} has a new response.',
  },

  // 8. security_alert
  {
    eventKey: 'security_alert',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Critical Security Alert: {{eventType}}',
    bodyTemplate: 'Security event {{eventType}} detected. Review Security Events immediately.',
  },
  {
    eventKey: 'security_alert',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'জরুরি সিকিউরিটি সতর্কতা: {{eventType}}',
    bodyTemplate: 'সিকিউরিটি ইভেন্ট {{eventType}} শনাক্ত হয়েছে। অনুগ্রহ করে অবিলম্বে পর্যালোচনা করুন।',
  },
  {
    eventKey: 'security_alert',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Critical Security Alert: {{eventType}}',
    bodyTemplate: '<p><strong>Security Alert:</strong> Event <code>{{eventType}}</code> was recorded on your Operix BD workspace.</p>',
  },
  {
    eventKey: 'security_alert',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'Critical Security Alert',
    bodyTemplate: 'Security event {{eventType}} requires immediate attention.',
  },

  // 9. tasks.assigned
  {
    eventKey: 'tasks.assigned',
    channel: 'IN_APP',
    locale: 'en',
    subject: 'Task Assigned: {{title}}',
    bodyTemplate: 'You have been assigned task "{{title}}" (Priority: {{priority}}).',
  },
  {
    eventKey: 'tasks.assigned',
    channel: 'IN_APP',
    locale: 'bn',
    subject: 'নতুন টাস্ক নির্ধারিত: {{title}}',
    bodyTemplate: 'আপনাকে "{{title}}" টাস্কটি দায়িত্ব দেওয়া হয়েছে (অগ্রাধিকার: {{priority}})।',
  },
  {
    eventKey: 'tasks.assigned',
    channel: 'EMAIL',
    locale: 'en',
    subject: 'Task Assigned: {{title}}',
    bodyTemplate: '<p>You have been assigned a new task: <strong>{{title}}</strong> (Priority: {{priority}}).</p>',
  },
  {
    eventKey: 'tasks.assigned',
    channel: 'EMAIL',
    locale: 'bn',
    subject: 'নতুন টাস্ক নির্ধারিত: {{title}}',
    bodyTemplate: '<p>আপনাকে নতুন একটি টাস্ক দেওয়া হয়েছে: <strong>{{title}}</strong> (অগ্রাধিকার: {{priority}})।</p>',
  },
  {
    eventKey: 'tasks.assigned',
    channel: 'WEB_PUSH',
    locale: 'en',
    subject: 'New Task Assigned',
    bodyTemplate: 'Task "{{title}}" assigned to you.',
  },
];

export async function seedPhase19Notifications(
  connectionString: string,
): Promise<SeededPhase19Result> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development Phase 19 synthetic seeds must never run in production');
  }

  const { ownerUserId } = await seedDevAuthUsers(connectionString);
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      let templatesUpserted = 0;
      for (const tpl of DEFAULT_TEMPLATES) {
        assertPiiSafePreview({
          channel: tpl.channel,
          subject: tpl.subject,
          bodyTemplate: tpl.bodyTemplate,
        });

        const existing = await tx
          .select({ id: schema.notificationTemplates.id })
          .from(schema.notificationTemplates)
          .where(
            and(
              isNull(schema.notificationTemplates.tenantId),
              eq(schema.notificationTemplates.eventKey, tpl.eventKey),
              eq(schema.notificationTemplates.channel, tpl.channel),
              eq(schema.notificationTemplates.locale, tpl.locale),
            ),
          )
          .limit(1);

        if (existing[0]) {
          await tx
            .update(schema.notificationTemplates)
            .set({
              subject: tpl.subject,
              bodyTemplate: tpl.bodyTemplate,
              isActive: true,
              updatedAt: new Date(),
            })
            .where(eq(schema.notificationTemplates.id, existing[0].id));
        } else {
          await tx.insert(schema.notificationTemplates).values({
            tenantId: null,
            eventKey: tpl.eventKey,
            channel: tpl.channel,
            locale: tpl.locale,
            subject: tpl.subject,
            bodyTemplate: tpl.bodyTemplate,
            isActive: true,
          });
        }
        templatesUpserted += 1;
      }

      const [existingNotif] = await tx
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.recipientUserId, ownerUserId),
            eq(schema.notifications.dedupKey, 'seed-p19-welcome-owner'),
          ),
        )
        .limit(1);

      let sampleNotificationsInserted = 0;
      if (!existingNotif) {
        const [insertedNotif] = await tx
          .insert(schema.notifications)
          .values({
            tenantId: null,
            recipientUserId: ownerUserId,
            category: 'SECURITY',
            severity: 'HIGH',
            eventKey: 'security_alert',
            title: 'Notification Centre Online',
            body: 'Multi-channel notification delivery, quiet hours, and Redis Socket.IO sync are active.',
            actionUrl: '/app/notifications',
            dedupKey: 'seed-p19-welcome-owner',
          })
          .returning({ id: schema.notifications.id });

        if (insertedNotif) {
          await tx.insert(schema.notificationDeliveries).values({
            tenantId: null,
            notificationId: insertedNotif.id,
            channel: 'IN_APP',
            provider: 'SOCKET_IO_REDIS',
            status: 'DELIVERED',
            sentAt: new Date(),
          });
          sampleNotificationsInserted = 1;
        }
      }

      return { templatesUpserted, sampleNotificationsInserted };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be configured');
  }
  const res = await seedPhase19Notifications(url);
  console.log('Seeded Phase 19 notifications:', res);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
