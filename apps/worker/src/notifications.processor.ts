import { createSign } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  NOTIFICATIONS_QUEUE,
  parseWorkerEnv,
  type WorkerEnv,
} from '@operix/config';
import {
  assertPiiSafePreview,
  evaluateFeatureFlag,
  isWithinQuietHours,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  renderNotificationTemplate,
  type NotificationChannel,
  type NotificationDto,
  type NotificationSeverity,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { sendSmtpMail, type SmtpSendParams } from './common/smtp-client.js';

export interface NotificationJobData {
  outboxEventId?: string;
  eventName?: string;
  tenantId?: string | null;
  aggregateType?: string;
  aggregateId?: string;
  recipientUserId?: string;
  taskId?: string;
  shiftId?: string;
  leaveId?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}

interface OutboxPayloadShape {
  notificationId?: string;
  tenantId?: string | null;
  recipientUserId?: string;
  recipientEmail?: string | null;
  channel?: NotificationChannel;
  eventKey?: string;
  locale?: 'en' | 'bn';
  severity?: NotificationSeverity;
  vars?: Record<string, string | number | boolean | null | undefined>;
  title?: string;
  body?: string;
  actionUrl?: string | null;
  smsRecipient?: {
    subjectType?: 'CLIENT' | 'CUSTOMER' | 'VISITOR';
    subjectId?: string | null;
    msisdn?: string | null;
  } | null;
  pushSubscription?: {
    endpoint?: string;
    keys?: { p256dh: string; auth: string };
  } | null;
  [key: string]: unknown;
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Multi-channel notification worker (`MOD-015`):
 * - Consumes direct channel jobs (`notify.email`, `notify.sms`, `notify.web_push`, `notify.whatsapp`)
 * - Normalizes domain outbox events routed to `notifications` (`tasks.assigned`, `billing.invoice_issued`, etc.)
 * - Records append-only `notification_deliveries` telemetry without crashing domain callers on provider outages (`TEST-088`)
 */
@Injectable()
export class NotificationsProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<NotificationJobData> | null = null;
  private queue: Queue<NotificationJobData> | null = null;
  private redisPub: Redis | null = null;
  private redisEmitter: Emitter | null = null;
  private mailSender: (params: SmtpSendParams) => Promise<string> = sendSmtpMail;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
          connectionTimeoutMillis: 5000,
        })
      : null;
  }

  setMailSenderForTest(mailSender: ((params: SmtpSendParams) => Promise<string>) | null): void {
    this.mailSender = mailSender ?? sendSmtpMail;
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  private getRedisEmitter(): Emitter | null {
    if (this.env.NODE_ENV === 'test') {
      return null;
    }
    if (this.redisEmitter) {
      return this.redisEmitter;
    }
    try {
      const client = new Redis(this.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      client.on('error', () => undefined);
      this.redisPub = client;
      this.redisEmitter = new Emitter(client).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.redisEmitter;
    } catch {
      return null;
    }
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue<NotificationJobData>(NOTIFICATIONS_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker<NotificationJobData>(
      NOTIFICATIONS_QUEUE,
      async (job: Job<NotificationJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 4,
      },
    );

    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Notifications BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'workforce-overdue-tasks-scan',
        { every: 60 * 60 * 1000 },
        {
          name: 'tasks.overdue_reminder_scan',
          data: {},
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering overdue task reminder scan',
        );
      });
  }

  async processJob(job: Job<NotificationJobData>): Promise<{ handled: boolean; note: string }> {
    const jobName = job.name || job.data.eventName || 'notification.event';

    if (jobName === 'tasks.overdue_reminder_scan' && this.pool) {
      const overdueCount = await this.countOverdueOpenTasks();
      this.logger.log({ overdueCount }, 'Checked overdue open tasks');
      return { handled: true, note: `overdueTasks=${overdueCount}` };
    }

    const nestedPayload = (
      job.data.payload && typeof job.data.payload === 'object'
        ? job.data.payload
        : job.data
    ) as OutboxPayloadShape;

    if (jobName.startsWith('notify.') && this.pool && nestedPayload.notificationId) {
      return this.executeChannelDelivery(jobName, nestedPayload, job.data.tenantId ?? nestedPayload.tenantId ?? null);
    }

    if (this.pool && nestedPayload.recipientUserId && UUID_REGEX.test(nestedPayload.recipientUserId)) {
      return this.materializeDomainEventNotification(
        jobName,
        job.data,
        nestedPayload,
      );
    }

    this.logger.log(
      {
        jobId: job.id,
        eventName: jobName,
        recipientUserId: nestedPayload.recipientUserId ?? null,
        taskId: job.data.taskId ?? null,
        shiftId: job.data.shiftId ?? null,
        leaveId: job.data.leaveId ?? null,
      },
      'Processed workforce/task notification trigger',
    );
    return { handled: true, note: jobName };
  }

  private async resolveRenderedTemplate(input: {
    tenantId: string | null;
    eventKey: string;
    channel: NotificationChannel;
    locale: 'en' | 'bn';
    vars: Record<string, string | number | boolean | null | undefined>;
    fallbackSubject: string;
    fallbackBody: string;
  }): Promise<{ subject: string | null; body: string; htmlBody: string | null }> {
    if (!this.pool) {
      return { subject: input.fallbackSubject, body: input.fallbackBody, htmlBody: input.fallbackBody };
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const { rows } = await client.query<{
        tenant_id: string | null;
        locale: string;
        subject: string | null;
        body_template: string;
      }>(
        `SELECT tenant_id, locale, subject, body_template
         FROM notification_templates
         WHERE event_key = $1
           AND channel = $2
           AND is_active = true
           AND locale = ANY($3::text[])
           AND (tenant_id = $4 OR tenant_id IS NULL)`,
        [input.eventKey, input.channel, [input.locale, 'en'], input.tenantId],
      );
      await client.query('COMMIT');

      const chosen =
        rows.find((t) => t.tenant_id === input.tenantId && t.locale === input.locale) ??
        rows.find((t) => t.tenant_id === null && t.locale === input.locale) ??
        rows.find((t) => t.tenant_id === input.tenantId && t.locale === 'en') ??
        rows.find((t) => t.tenant_id === null && t.locale === 'en') ??
        null;

      const subjectTpl = chosen ? chosen.subject : input.fallbackSubject;
      const bodyTpl = chosen ? chosen.body_template : input.fallbackBody;

      assertPiiSafePreview({
        channel: input.channel,
        subject: subjectTpl,
        bodyTemplate: bodyTpl,
      });

      const renderedSubject = subjectTpl
        ? renderNotificationTemplate({
            template: subjectTpl,
            vars: input.vars,
            escapeHtmlValues: false,
          })
        : null;

      if (input.channel === 'EMAIL') {
        const htmlBody = renderNotificationTemplate({
          template: bodyTpl,
          vars: input.vars,
          escapeHtmlValues: true,
        });
        const textBody = htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return { subject: renderedSubject, body: textBody, htmlBody };
      }

      const plainBody = renderNotificationTemplate({
        template: bodyTpl,
        vars: input.vars,
        escapeHtmlValues: false,
      });
      return { subject: renderedSubject, body: plainBody, htmlBody: null };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), eventKey: input.eventKey },
        'Template resolution fell back to safe default text',
      );
      return {
        subject: input.fallbackSubject,
        body: input.fallbackBody,
        htmlBody: input.fallbackBody,
      };
    } finally {
      client.release();
    }
  }

  private async insertDeliveryRecord(input: {
    tenantId: string | null;
    notificationId: string;
    channel: NotificationChannel;
    provider: string;
    providerMessageId?: string | null;
    status: 'SENT' | 'DELIVERED' | 'FAILED' | 'UNKNOWN';
    errorMessage?: string | null;
  }): Promise<void> {
    if (!this.pool) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      await client.query(
        `INSERT INTO notification_deliveries (
           tenant_id, notification_id, channel, provider, provider_message_id, status, error_message, sent_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          input.tenantId,
          input.notificationId,
          input.channel,
          input.provider,
          input.providerMessageId ?? null,
          input.status,
          input.errorMessage ?? null,
          input.status === 'SENT' || input.status === 'DELIVERED' ? new Date() : null,
        ],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed persisting notification_deliveries audit row',
      );
    } finally {
      client.release();
    }
  }

  private async executeChannelDelivery(
    jobName: string,
    payload: OutboxPayloadShape,
    tenantId: string | null,
  ): Promise<{ handled: boolean; note: string }> {
    const channelRaw = (payload.channel ?? jobName.replace('notify.', '').toUpperCase()) as NotificationChannel;
    const notificationId = payload.notificationId!;
    const locale: 'en' | 'bn' = payload.locale === 'bn' ? 'bn' : 'en';
    const rendered = await this.resolveRenderedTemplate({
      tenantId,
      eventKey: payload.eventKey ?? 'general.alert',
      channel: channelRaw,
      locale,
      vars: payload.vars ?? {},
      fallbackSubject: payload.title ?? 'Operix BD Notification',
      fallbackBody: payload.body ?? '',
    });

    if (channelRaw === 'EMAIL') {
      const to = payload.recipientEmail;
      const providerName = this.env.SMTP_HOST === 'localhost' ? 'MAILPIT_SMTP' : 'SMTP_EMAIL';
      if (!to) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'EMAIL',
          provider: providerName,
          status: 'FAILED',
          errorMessage: 'Recipient email address missing',
        });
        return { handled: true, note: 'email:missing-recipient' };
      }

      if (this.env.NODE_ENV === 'test' && this.mailSender === sendSmtpMail) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'EMAIL',
          provider: providerName,
          providerMessageId: `test-worker-mail-${Date.now()}`,
          status: 'SENT',
        });
        return { handled: true, note: 'email:sent-test' };
      }

      try {
        const msgId = await this.mailSender({
          host: this.env.SMTP_HOST,
          port: this.env.SMTP_PORT,
          user: this.env.SMTP_USER,
          pass: this.env.SMTP_PASS,
          from: this.env.EMAIL_FROM,
          to,
          subject: rendered.subject ?? 'Operix BD Notification',
          text: rendered.body,
          html: rendered.htmlBody ?? rendered.body,
        });
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'EMAIL',
          provider: providerName,
          providerMessageId: msgId.slice(0, 200),
          status: 'SENT',
        });
        return { handled: true, note: 'email:sent' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'EMAIL',
          provider: providerName,
          status: 'FAILED',
          errorMessage: msg.slice(0, 500),
        });
        // Provider bounce/connection failures are logged to notification_deliveries without throwing
        return { handled: true, note: 'email:failed-logged' };
      }
    }

    if (channelRaw === 'SMS') {
      const smsAllowed = await this.checkSmsFeatureAndConsent(tenantId, payload.smsRecipient);
      if (!smsAllowed.allowed) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'SMS',
          provider: 'BTRC_SMS_GATEWAY',
          status: 'UNKNOWN',
          errorMessage: smsAllowed.reason,
        });
        return { handled: true, note: 'sms:skipped' };
      }

      if (!this.env.SMS_PROVIDER_URL || !this.env.SMS_API_KEY || !this.env.SMS_SENDER_ID) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'SMS',
          provider: 'BTRC_SMS_GATEWAY',
          status: 'UNKNOWN',
          errorMessage: 'SKIPPED: BTRC A2P SMS credentials not configured',
        });
        return { handled: true, note: 'sms:unconfigured' };
      }

      try {
        const res = await fetch(this.env.SMS_PROVIDER_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.env.SMS_API_KEY}`,
          },
          body: JSON.stringify({
            senderId: this.env.SMS_SENDER_ID,
            to: payload.smsRecipient?.msisdn ?? '',
            message: rendered.body,
          }),
          signal: AbortSignal.timeout(this.env.SMS_TIMEOUT_MS),
        });
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'SMS',
          provider: 'BTRC_SMS_GATEWAY',
          providerMessageId: res.ok ? `btrc-${Date.now()}` : null,
          status: res.ok ? 'SENT' : 'FAILED',
          errorMessage: res.ok ? null : `BTRC HTTP ${res.status}`,
        });
      } catch (err) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'SMS',
          provider: 'BTRC_SMS_GATEWAY',
          status: 'FAILED',
          errorMessage: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        });
      }
      return { handled: true, note: 'sms:processed' };
    }

    if (channelRaw === 'WEB_PUSH') {
      const sub = payload.pushSubscription;
      if (!sub?.endpoint || !this.env.VAPID_PUBLIC_KEY || !this.env.VAPID_PRIVATE_KEY) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'WEB_PUSH',
          provider: 'WEB_PUSH_VAPID',
          status: 'UNKNOWN',
          errorMessage: 'SKIPPED: Web Push VAPID keys or endpoint not configured',
        });
        return { handled: true, note: 'push:skipped' };
      }

      try {
        const origin = new URL(sub.endpoint).origin;
        const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
        const claims = toBase64Url(
          JSON.stringify({
            aud: origin,
            exp: Math.floor(Date.now() / 1000) + 12 * 3600,
            sub: this.env.VAPID_SUBJECT,
          }),
        );
        const signer = createSign('SHA256');
        signer.update(`${header}.${claims}`);
        signer.end();
        const sig = toBase64Url(
          signer.sign({ key: this.env.VAPID_PRIVATE_KEY, dsaEncoding: 'ieee-p1363' }),
        );
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            TTL: '60',
            Authorization: `vapid t=${header}.${claims}.${sig}, k=${this.env.VAPID_PUBLIC_KEY}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            title: rendered.subject ?? 'Operix BD',
            body: rendered.body,
            actionUrl: payload.actionUrl ?? null,
          }),
          signal: AbortSignal.timeout(5000),
        });
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'WEB_PUSH',
          provider: 'WEB_PUSH_VAPID',
          providerMessageId: res.ok ? `push-${Date.now()}` : null,
          status: res.ok ? 'SENT' : 'FAILED',
          errorMessage: res.ok ? null : `Push HTTP ${res.status}`,
        });
      } catch (err) {
        await this.insertDeliveryRecord({
          tenantId,
          notificationId,
          channel: 'WEB_PUSH',
          provider: 'WEB_PUSH_VAPID',
          status: 'FAILED',
          errorMessage: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        });
      }
      return { handled: true, note: 'push:processed' };
    }

    await this.insertDeliveryRecord({
      tenantId,
      notificationId,
      channel: channelRaw,
      provider: channelRaw === 'WHATSAPP' ? 'WHATSAPP_TEMPLATE' : channelRaw,
      status: 'UNKNOWN',
      errorMessage: 'SKIPPED: channel template dispatch awaiting provider template registration',
    });
    return { handled: true, note: `${channelRaw.toLowerCase()}:recorded` };
  }

  private async checkSmsFeatureAndConsent(
    tenantId: string | null,
    smsRecipient: OutboxPayloadShape['smsRecipient'],
  ): Promise<{ allowed: boolean; reason: string | null }> {
    if (!this.pool) {
      return { allowed: false, reason: 'Database unavailable for SMS gate' };
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const flagRes = await client.query<{
        default_enabled: boolean;
        tenant_overrides: Record<string, boolean> | null;
      }>(
        `SELECT default_enabled, tenant_overrides FROM feature_flags WHERE flag_key = 'sms_enabled' LIMIT 1`,
      );
      const flag = flagRes.rows[0];
      const enabled = flag
        ? evaluateFeatureFlag({
            defaultEnabled: flag.default_enabled,
            tenantOverrides: flag.tenant_overrides,
            tenantId,
          })
        : false;
      if (!enabled) {
        await client.query('COMMIT');
        return {
          allowed: false,
          reason: 'SKIPPED: sms_enabled feature flag disabled awaiting BTRC Masking Sender ID',
        };
      }
      if (!smsRecipient?.subjectId) {
        await client.query('COMMIT');
        return { allowed: false, reason: 'SKIPPED: missing consent subjectId for SMS_OPT_IN check' };
      }

      const consentRes = await client.query<{ granted: boolean }>(
        `SELECT granted FROM consent_records
         WHERE subject_type = $1
           AND subject_id = $2
           AND consent_type = 'SMS_OPT_IN'
           AND revoked_at IS NULL
         ORDER BY recorded_at DESC LIMIT 1`,
        [smsRecipient.subjectType ?? 'CUSTOMER', smsRecipient.subjectId],
      );
      await client.query('COMMIT');

      if (!consentRes.rows[0]?.granted) {
        return { allowed: false, reason: 'SKIPPED: recipient SMS_OPT_IN consent missing or revoked' };
      }
      return { allowed: true, reason: null };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      return { allowed: false, reason: err instanceof Error ? err.message : 'SMS check failed' };
    } finally {
      client.release();
    }
  }

  private async materializeDomainEventNotification(
    jobName: string,
    data: NotificationJobData,
    payload: OutboxPayloadShape,
  ): Promise<{ handled: boolean; note: string }> {
    if (!this.pool || !payload.recipientUserId) {
      return { handled: true, note: jobName };
    }

    const tenantId = data.tenantId ?? payload.tenantId ?? null;
    const recipientUserId = payload.recipientUserId;
    const dedupKey = data.outboxEventId ? `outbox-${data.outboxEventId}` : `${jobName}-${data.aggregateId ?? ''}`;
    const eventKey = jobName;
    const category = jobName.startsWith('tasks')
      ? 'TASKS'
      : jobName.startsWith('billing')
        ? 'BILLING'
        : jobName.startsWith('sla')
          ? 'SLA'
          : 'GENERAL';

    const vars = {
      title: String(payload.title ?? jobName),
      priority: String(payload.priority ?? 'NORMAL'),
      orderNumber: String(payload.orderNumber ?? ''),
      invoiceNumber: String(payload.invoiceNumber ?? ''),
    };

    const client = await this.pool.connect();
    let createdNotif: NotificationDto | null = null;
    let recipientEmail: string | null = null;
    let tenantLocale: 'en' | 'bn' = 'en';
    let tenantTz = 'Asia/Dhaka';
    let emailEnabled = true;
    let withinQuiet = false;

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      if (tenantId) {
        const tRes = await client.query<{ locale: string; timezone: string }>(
          `SELECT locale, timezone FROM tenants WHERE id = $1 LIMIT 1`,
          [tenantId],
        );
        if (tRes.rows[0]?.locale === 'bn') tenantLocale = 'bn';
        if (tRes.rows[0]?.timezone) tenantTz = tRes.rows[0].timezone;
      }

      const uRes = await client.query<{ email: string }>(
        `SELECT email FROM users WHERE id = $1 LIMIT 1`,
        [recipientUserId],
      );
      recipientEmail = uRes.rows[0]?.email ?? null;

      const prefRes = await client.query<{
        email_enabled: boolean;
        quiet_hours_start: string | null;
        quiet_hours_end: string | null;
      }>(
        `SELECT email_enabled, quiet_hours_start, quiet_hours_end
         FROM notification_preferences
         WHERE user_id = $1 AND category IN ($2, 'GENERAL')
         ORDER BY CASE WHEN category = $2 THEN 0 ELSE 1 END LIMIT 1`,
        [recipientUserId, category],
      );
      const pref = prefRes.rows[0];
      if (pref) {
        emailEnabled = pref.email_enabled;
        withinQuiet = isWithinQuietHours({
          timezone: tenantTz,
          quietHoursStart: pref.quiet_hours_start?.slice(0, 5) ?? null,
          quietHoursEnd: pref.quiet_hours_end?.slice(0, 5) ?? null,
          severity: 'NORMAL',
        });
      }

      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
    } finally {
      client.release();
    }

    const renderedInApp = await this.resolveRenderedTemplate({
      tenantId,
      eventKey,
      channel: 'IN_APP',
      locale: tenantLocale,
      vars,
      fallbackSubject: vars.title,
      fallbackBody: `${eventKey}: ${vars.title}`,
    });

    const insertClient = await this.pool.connect();
    try {
      await insertClient.query('BEGIN');
      await insertClient.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const ins = await insertClient.query<{
        id: string;
        tenant_id: string | null;
        recipient_user_id: string;
        category: string;
        severity: string;
        event_key: string;
        title: string;
        body: string;
        action_url: string | null;
        read_at: Date | null;
        created_at: Date;
      }>(
        `INSERT INTO notifications (
           tenant_id, recipient_user_id, category, severity, event_key, title, body, dedup_key
         ) VALUES ($1, $2, $3, 'NORMAL', $4, $5, $6, $7)
         ON CONFLICT (recipient_user_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
         RETURNING id, tenant_id, recipient_user_id, category, severity, event_key, title, body, action_url, read_at, created_at`,
        [
          tenantId,
          recipientUserId,
          category,
          eventKey,
          (renderedInApp.subject ?? vars.title).slice(0, 200),
          renderedInApp.body,
          dedupKey,
        ],
      );

      const row = ins.rows[0];
      if (row) {
        createdNotif = {
          id: row.id,
          tenantId: row.tenant_id,
          recipientUserId: row.recipient_user_id,
          category: row.category,
          severity: row.severity as NotificationSeverity,
          eventKey: row.event_key,
          title: row.title,
          body: row.body,
          actionUrl: row.action_url,
          readAt: row.read_at ? row.read_at.toISOString() : null,
          createdAt: row.created_at.toISOString(),
        };
      }
      await insertClient.query('COMMIT');
    } catch {
      await insertClient.query('ROLLBACK').catch(() => undefined);
    } finally {
      insertClient.release();
    }

    if (!createdNotif) {
      return { handled: true, note: `${jobName}:deduplicated` };
    }

    await this.insertDeliveryRecord({
      tenantId,
      notificationId: createdNotif.id,
      channel: 'IN_APP',
      provider: 'SOCKET_IO_REDIS',
      status: 'DELIVERED',
    });

    const emitter = this.getRedisEmitter();
    if (emitter) {
      emitter
        .to(`user:${recipientUserId}:notifications`)
        .emit(REALTIME_EVENTS.NOTIFICATIONS_CREATED, { notification: createdNotif });
    }

    if (emailEnabled && !withinQuiet && recipientEmail) {
      await this.executeChannelDelivery(
        'notify.email',
        {
          notificationId: createdNotif.id,
          tenantId,
          recipientUserId,
          recipientEmail,
          channel: 'EMAIL',
          eventKey,
          locale: tenantLocale,
          vars,
          title: createdNotif.title,
          body: createdNotif.body,
        },
        tenantId,
      );
    }

    return { handled: true, note: jobName };
  }

  private async countOverdueOpenTasks(): Promise<number> {
    if (!this.pool) return 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const res = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM tasks
         WHERE due_at IS NOT NULL
           AND due_at < NOW()
           AND status IN ('OPEN', 'IN_PROGRESS', 'BLOCKED')`,
      );
      await client.query('COMMIT');
      return Number(res.rows[0]?.total ?? 0);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.queue) {
      await this.queue.close().catch(() => undefined);
      this.queue = null;
    }
    if (this.redisPub) {
      const client = this.redisPub;
      this.redisPub = null;
      this.redisEmitter = null;
      if (client.status !== 'wait' && client.status !== 'end') {
        await client.quit().catch(() => client.disconnect());
      }
    }
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
    }
  }
}
