import { Global, Injectable, Module } from '@nestjs/common';
import { scrubSensitivePiiAndSecrets } from '@operix/contracts';
import { getCorrelationId } from '../observability/correlation.js';
import { type OperixTx } from '../database/tenant-db.service.js';
import { auditLogs } from '../database/schema/index.js';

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
  sanitize(value: unknown): unknown {
    if (value === null || value === undefined) {
      return null;
    }
    return scrubSensitivePiiAndSecrets(value);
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
