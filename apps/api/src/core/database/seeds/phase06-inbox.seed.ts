import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { seedDevAuthUsers } from './dev-auth.seed.js';
import { seedPhase05Customers } from './phase05-customers.seed.js';

export async function seedPhase06Inbox(connectionString: string): Promise<{
  conversationIds: string[];
}> {
  if (Reflect.get(process.env, 'NODE_ENV') === 'production') {
    throw new Error('Development inbox seeds must never run in production');
  }

  const { tenantAId, tenantBId, execUserId, opsManagerUserId } = await seedDevAuthUsers(
    connectionString,
  );
  const { seededCustomerIds } = await seedPhase05Customers(connectionString);

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const existing = await tx
        .select({ id: schema.conversations.id })
        .from(schema.conversations)
        .where(eq(schema.conversations.tenantId, tenantAId));

      if (existing.length > 0) {
        return { conversationIds: existing.map((c) => c.id) };
      }

      const [messengerConn] = await tx
        .insert(schema.channelConnections)
        .values({
          tenantId: tenantAId,
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_dhaka_loom_001',
          displayName: 'Dhaka Loom Couture FB',
          status: 'ACTIVE',
          metadata: { adapter: 'LOOPBACK', verifiedForDev: true },
          lastSyncedAt: new Date(),
        })
        .returning({ id: schema.channelConnections.id });

      const [waConn] = await tx
        .insert(schema.channelConnections)
        .values({
          tenantId: tenantAId,
          channel: 'WHATSAPP',
          externalAccountId: 'wa_num_dhaka_loom_001',
          displayName: 'Dhaka Loom WhatsApp',
          status: 'ACTIVE',
          metadata: { adapter: 'LOOPBACK', phoneNumber: '+8801700001122' },
          lastSyncedAt: new Date(),
        })
        .returning({ id: schema.channelConnections.id });

      await tx
        .insert(schema.channelConnections)
        .values({
          tenantId: tenantBId,
          channel: 'MESSENGER',
          externalAccountId: 'fb_page_ctg_tea_002',
          displayName: 'Chattogram Tea House FB',
          status: 'ACTIVE',
          metadata: { adapter: 'LOOPBACK' },
          lastSyncedAt: new Date(),
        })
        .onConflictDoNothing();

      if (!messengerConn || !waConn) {
        throw new Error('Failed to create seed channel connections');
      }

      const firstCustomerId = seededCustomerIds[0];
      const secondCustomerId = seededCustomerIds[1] ?? seededCustomerIds[0];
      if (!firstCustomerId || !secondCustomerId) {
        throw new Error('Phase 05 customer seeds missing for Phase 06 inbox seeding');
      }

      const now = Date.now();
      const fifteenMinutesAgo = new Date(now - 15 * 60 * 1000);
      const tenMinutesAgo = new Date(now - 10 * 60 * 1000);
      const fiveMinutesAgo = new Date(now - 5 * 60 * 1000);
      const threeDaysAgo = new Date(now - 3 * 24 * 60 * 60 * 1000);

      const [convo1] = await tx
        .insert(schema.conversations)
        .values({
          tenantId: tenantAId,
          channelConnectionId: messengerConn.id,
          customerId: firstCustomerId,
          externalThreadId: 'psid_dhaka_farhana_01',
          status: 'OPEN',
          priority: 'HIGH',
          assignedUserId: execUserId,
          unreadCount: 1,
          lastMessagePreview: 'Delivery Dhaka bhitore koita din lagbe?',
          lastCustomerMessageAt: fiveMinutesAgo,
          lastMessageAt: fiveMinutesAgo,
          firstResponseAt: tenMinutesAgo,
        })
        .returning({ id: schema.conversations.id });

      const [convo2] = await tx
        .insert(schema.conversations)
        .values({
          tenantId: tenantAId,
          channelConnectionId: waConn.id,
          customerId: secondCustomerId,
          externalThreadId: '+8801819334455',
          status: 'PENDING',
          priority: 'NORMAL',
          assignedUserId: null,
          unreadCount: 2,
          lastMessagePreview: 'Chattogram e COD te delivery koita din lagbe vai?',
          lastCustomerMessageAt: threeDaysAgo,
          lastMessageAt: threeDaysAgo,
        })
        .returning({ id: schema.conversations.id });

      if (!convo1 || !convo2) {
        throw new Error('Failed to create sample conversations');
      }

      await tx.insert(schema.conversationAssignments).values({
        tenantId: tenantAId,
        conversationId: convo1.id,
        assignedToUserId: execUserId,
        assignedByUserId: opsManagerUserId,
        reason: 'Initial VIP Messenger routing',
      });

      await tx.insert(schema.conversationTags).values([
        {
          tenantId: tenantAId,
          conversationId: convo1.id,
          tag: 'jamdani',
          addedBy: execUserId,
        },
        {
          tenantId: tenantAId,
          conversationId: convo1.id,
          tag: 'dhaka-cod',
          addedBy: execUserId,
        },
        {
          tenantId: tenantAId,
          conversationId: convo2.id,
          tag: 'outside-dhaka',
          addedBy: opsManagerUserId,
        },
      ]);

      await tx.insert(schema.messages).values([
        {
          tenantId: tenantAId,
          conversationId: convo1.id,
          externalMessageId: 'mid_loopback_001',
          direction: 'INBOUND',
          senderType: 'CUSTOMER',
          messageType: 'TEXT',
          body: 'Assalamu alaikum, Jamdani three-piece ta ki stock e ache?',
          deliveryStatus: 'DELIVERED',
          deliveredAt: fifteenMinutesAgo,
          createdAt: fifteenMinutesAgo,
        },
        {
          tenantId: tenantAId,
          conversationId: convo1.id,
          externalMessageId: 'mid_loopback_002',
          direction: 'OUTBOUND',
          senderType: 'AGENT',
          messageType: 'TEXT',
          body: 'Walaikum assalam! Ji apu, Jamdani 3-piece ready stock e ache (৳2,850).',
          deliveryStatus: 'READ',
          sentByUserId: execUserId,
          sentAt: tenMinutesAgo,
          deliveredAt: tenMinutesAgo,
          readAt: new Date(now - 8 * 60 * 1000),
          createdAt: tenMinutesAgo,
        },
        {
          tenantId: tenantAId,
          conversationId: convo1.id,
          externalMessageId: 'mid_loopback_003',
          direction: 'INBOUND',
          senderType: 'CUSTOMER',
          messageType: 'TEXT',
          body: 'Delivery Dhaka bhitore koita din lagbe?',
          deliveryStatus: 'DELIVERED',
          deliveredAt: fiveMinutesAgo,
          createdAt: fiveMinutesAgo,
        },
        {
          tenantId: tenantAId,
          conversationId: convo2.id,
          externalMessageId: 'wamid_loopback_001',
          direction: 'INBOUND',
          senderType: 'CUSTOMER',
          messageType: 'TEXT',
          body: 'Chattogram e COD te delivery koita din lagbe vai?',
          deliveryStatus: 'DELIVERED',
          deliveredAt: threeDaysAgo,
          createdAt: threeDaysAgo,
        },
      ]);

      await tx.insert(schema.internalNotes).values({
        tenantId: tenantAId,
        conversationId: convo1.id,
        authorUserId: opsManagerUserId,
        body: 'Internal Note: Repeat Banani buyer — always confirm ৳70 Dhaka COD rate and same-week dispatch.',
      });

      await tx
        .insert(schema.savedReplies)
        .values([
          {
            tenantId: tenantAId,
            shortcut: 'greeting',
            title: 'Customer Welcome / স্বাগতম',
            bodyEn:
              'Assalamu alaikum! Thank you for contacting Dhaka Loom Couture. How can we assist with your order today?',
            bodyBn:
              'আসসালামু আলাইকুম! ঢাকা লুম কুতুর-এ যোগাযোগ করার জন্য ধন্যবাদ। আপনার অর্ডার বা পণ্য সম্পর্কে কীভাবে সাহায্য করতে পারি?',
            createdBy: opsManagerUserId,
          },
          {
            tenantId: tenantAId,
            shortcut: 'delivery_fee',
            title: 'Delivery Charges (BDT) / ডেলিভারি চার্জ',
            bodyEn:
              'Inside Dhaka delivery is ৳70 (24–48 hours). Outside Dhaka is ৳130 (2–4 days) via Cash on Delivery.',
            bodyBn:
              'ঢাকার ভেতরে ডেলিভারি চার্জ ৭০ টাকা (২৪–৪৮ ঘণ্টা) এবং ঢাকার বাইরে ১৩০ টাকা (২–৪ দিন) ক্যাশ অন ডেলিভারি।',
            createdBy: opsManagerUserId,
          },
          {
            tenantId: tenantAId,
            shortcut: 'cod_confirm',
            title: 'COD Order Details Request',
            bodyEn:
              'Please share your full delivery address (Area & District), phone number (01XXXXXXXXX), and quantity so we can book your COD order.',
            bodyBn:
              'অর্ডারটি কনফার্ম করতে আপনার সম্পূর্ণ ঠিকানা (এলাকা ও জেলা), মোবাইল নম্বর (01XXXXXXXXX) এবং পরিমাণ জানান।',
            createdBy: opsManagerUserId,
          },
        ])
        .onConflictDoNothing();

      return { conversationIds: [convo1.id, convo2.id] };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set');
  }
  const result = await seedPhase06Inbox(url);
  console.log('Seeded Phase 06 Unified Inbox:', result);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Phase 06 inbox seed failed:', err);
    process.exit(1);
  });
}
