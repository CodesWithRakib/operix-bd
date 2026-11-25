import { Global, Injectable, Module } from '@nestjs/common';
import { getCorrelationId } from '../observability/correlation.js';
import { type OperixTx } from '../database/tenant-db.service.js';
import { auditLogs } from '../database/schema/index.js';

const SENSITIVE_KEY_REGEX =
  /password|token|secret|authorization|cookie|csrf|encrypted|privatekey|apikey|backupcodes/i;

export interface AuditEntryInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  actorType: 'USER' | 'SYSTEM_WORKER' | 'INTEGRATION_SERVICE';
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeData?: unknown;
  afterData?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  sanitize(value: unknown, depth = 0): unknown {
    if (depth > 8 || value === null || value === undefined) {
      return value ?? null;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitize(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (SENSITIVE_KEY_REGEX.test(k)) {
          out[k] = '[REDACTED]';
        } else {
          out[k] = this.sanitize(v, depth + 1);
        }
      }
      return out;
    }
    return value;
  }

  async record(tx: OperixTx, input: AuditEntryInput): Promise<void> {
    await tx.insert(auditLogs).values({
      tenantId: input.tenantId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorType: input.actorType,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeData: input.beforeData !== undefined ? this.sanitize(input.beforeData) : null,
      afterData: input.afterData !== undefined ? this.sanitize(input.afterData) : null,
      reason: input.reason ?? null,
      requestId: getCorrelationId(),
      ipAddress: input.ipAddress ?? null,
    });
  }
}

@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
