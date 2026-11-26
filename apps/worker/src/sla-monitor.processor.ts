import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  parseWorkerEnv,
  SLA_MONITOR_QUEUE,
  TICKET_AUTO_CLOSE_DAYS,
  type WorkerEnv,
} from '@operix/config';
import {
  reconstructSlaTimeline,
  type BusinessHourRule,
  type SlaEventType,
} from '@operix/contracts';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export interface SlaMonitorJobData {
  tenantId?: string;
  triggeredBy?: string;
}

interface RawSlaEventRow {
  tenant_id: string;
  policy_id: string;
  entity_type: string;
  entity_id: string;
  event_type: SlaEventType;
  occurred_at: Date | string;
  override_reason: string | null;
  target_type: string;
  first_response_minutes: number;
  resolution_minutes: number;
  use_business_hours: boolean;
  timezone: string | null;
}

@Injectable()
export class SlaMonitorProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaMonitorProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<SlaMonitorJobData> | null = null;
  private queue: Queue<SlaMonitorJobData> | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
          connectionTimeoutMillis: 5000,
        })
      : null;
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue<SlaMonitorJobData>(SLA_MONITOR_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker<SlaMonitorJobData>(
      SLA_MONITOR_QUEUE,
      async (job: Job<SlaMonitorJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 2,
      },
    );
    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'SLA monitor BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'quality-sla-monitor-sweep',
        { every: 2 * 60 * 1000 },
        {
          name: 'sla.monitor_sweep',
          data: { triggeredBy: 'scheduler' },
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering SLA monitor scheduler',
        );
      });
  }

  async processJob(job: Job<SlaMonitorJobData>): Promise<{
    warningsEmitted: number;
    breachesEmitted: number;
    expiredApprovals: number;
    autoClosedTickets: number;
  }> {
    if (!this.pool) {
      return { warningsEmitted: 0, breachesEmitted: 0, expiredApprovals: 0, autoClosedTickets: 0 };
    }
    const result = await this.sweepActiveClocks(new Date(), job.data.tenantId);
    if (
      result.warningsEmitted > 0 ||
      result.breachesEmitted > 0 ||
      result.expiredApprovals > 0 ||
      result.autoClosedTickets > 0
    ) {
      this.logger.log(result, 'SLA monitor & portal/support sweep processed events');
    }
    return result;
  }

  async sweepActiveClocks(
    now = new Date(),
    onlyTenantId?: string,
  ): Promise<{
    warningsEmitted: number;
    breachesEmitted: number;
    expiredApprovals: number;
    autoClosedTickets: number;
  }> {
    if (!this.pool) {
      return { warningsEmitted: 0, breachesEmitted: 0, expiredApprovals: 0, autoClosedTickets: 0 };
    }

    const client = await this.pool.connect();
    let warningsEmitted = 0;
    let breachesEmitted = 0;

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const eventRes = await client.query<RawSlaEventRow>(
        `SELECT e.tenant_id, e.policy_id, e.entity_type, e.entity_id, e.event_type,
                e.occurred_at, e.override_reason,
                p.target_type, p.first_response_minutes, p.resolution_minutes, p.use_business_hours,
                t.timezone
         FROM sla_events e
         JOIN sla_policies p ON p.id = e.policy_id
         JOIN tenants t ON t.id = e.tenant_id
         WHERE p.is_active = true
           AND ($1::uuid IS NULL OR e.tenant_id = $1::uuid)
         ORDER BY e.occurred_at ASC`,
        [onlyTenantId ?? null],
      );

      if (eventRes.rows.length > 0) {
        const tenantIds = Array.from(new Set(eventRes.rows.map((r) => r.tenant_id)));
        const [hoursRes, holidaysRes] = await Promise.all([
          client.query<{
            tenant_id: string;
            day_of_week: number;
            is_open: boolean;
            open_time: string;
            close_time: string;
          }>(
            `SELECT tenant_id, day_of_week, is_open, open_time::text, close_time::text
             FROM tenant_business_hours WHERE tenant_id = ANY($1::uuid[])`,
            [tenantIds],
          ),
          client.query<{ tenant_id: string; holiday_date: string }>(
            `SELECT tenant_id, holiday_date::text FROM tenant_holidays WHERE tenant_id = ANY($1::uuid[])`,
            [tenantIds],
          ),
        ]);

        const hoursMap = new Map<string, BusinessHourRule[]>();
        for (const h of hoursRes.rows) {
          const list = hoursMap.get(h.tenant_id) ?? [];
          list.push({
            dayOfWeek: h.day_of_week,
            isOpen: h.is_open,
            openTime: h.open_time,
            closeTime: h.close_time,
          });
          hoursMap.set(h.tenant_id, list);
        }

        const holidaysMap = new Map<string, string[]>();
        for (const hol of holidaysRes.rows) {
          const list = holidaysMap.get(hol.tenant_id) ?? [];
          list.push(hol.holiday_date);
          holidaysMap.set(hol.tenant_id, list);
        }

        const grouped = new Map<string, RawSlaEventRow[]>();
        for (const row of eventRes.rows) {
          const key = `${row.tenant_id}:${row.entity_type}:${row.entity_id}`;
          const list = grouped.get(key) ?? [];
          list.push(row);
          grouped.set(key, list);
        }

        for (const rows of grouped.values()) {
          const first = rows[0]!;
          const recordedTypes = new Set(rows.map((r) => r.event_type));
          if (recordedTypes.has('MET') || recordedTypes.has('OVERRIDDEN')) {
            continue;
          }

          const targetMinutes =
            first.target_type === 'INBOX_FRT'
              ? first.first_response_minutes
              : first.resolution_minutes;

          const timeline = reconstructSlaTimeline({
            events: rows.map((r) => ({
              eventType: r.event_type,
              occurredAt: new Date(r.occurred_at),
              overrideReason: r.override_reason,
            })),
            targetMinutes,
            businessHours: hoursMap.get(first.tenant_id) ?? [],
            holidays: holidaysMap.get(first.tenant_id) ?? [],
            timezone: first.timezone ?? DEFAULT_TIMEZONE,
            useBusinessHours: first.use_business_hours,
            now,
          });

          if (timeline.currentState === 'BREACHED' && !recordedTypes.has('BREACHED')) {
            await client.query(
              `INSERT INTO sla_events (tenant_id, policy_id, entity_type, entity_id, event_type, elapsed_business_minutes)
               VALUES ($1, $2, $3, $4, 'BREACHED', $5)`,
              [
                first.tenant_id,
                first.policy_id,
                first.entity_type,
                first.entity_id,
                timeline.elapsedBusinessMinutes,
              ],
            );
            breachesEmitted += 1;
          } else if (timeline.currentState === 'WARNING' && !recordedTypes.has('WARNING')) {
            await client.query(
              `INSERT INTO sla_events (tenant_id, policy_id, entity_type, entity_id, event_type, elapsed_business_minutes)
               VALUES ($1, $2, $3, $4, 'WARNING', $5)`,
              [
                first.tenant_id,
                first.policy_id,
                first.entity_type,
                first.entity_id,
                timeline.elapsedBusinessMinutes,
              ],
            );
            warningsEmitted += 1;
          }
        }
      }

      const expiredApprovalsRes = await client.query<{ id: string }>(
        `UPDATE client_approvals
         SET status = 'EXPIRED',
             updated_at = $1
         WHERE status = 'PENDING'
           AND expires_at IS NOT NULL
           AND expires_at <= $1
           AND ($2::uuid IS NULL OR tenant_id = $2::uuid)
         RETURNING id`,
        [now, onlyTenantId ?? null],
      );

      const autoClosedRes = await client.query<{ id: string }>(
        `WITH closed AS (
           UPDATE support_tickets
           SET status = 'CLOSED',
               updated_at = $1
           WHERE status = 'RESOLVED'
             AND resolved_at IS NOT NULL
             AND resolved_at <= ($1::timestamptz - ($2::int * INTERVAL '1 day'))
             AND ($3::uuid IS NULL OR tenant_id = $3::uuid)
           RETURNING id, tenant_id, created_by
         )
         INSERT INTO ticket_events (tenant_id, ticket_id, actor_user_id, event_type, metadata)
         SELECT
           tenant_id,
           id,
           created_by,
           'AUTO_CLOSED',
           jsonb_build_object('reason', 'Auto-closed after ' || $2::text || ' days in RESOLVED status')
         FROM closed
         RETURNING ticket_id AS id`,
        [now, TICKET_AUTO_CLOSE_DAYS, onlyTenantId ?? null],
      );

      await client.query('COMMIT');
      return {
        warningsEmitted,
        breachesEmitted,
        expiredApprovals: expiredApprovalsRes.rowCount ?? expiredApprovalsRes.rows.length,
        autoClosedTickets: autoClosedRes.rowCount ?? autoClosedRes.rows.length,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    await this.pool?.end();
  }
}
