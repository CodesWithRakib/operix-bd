import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DeliveryStatus } from '@operix/contracts';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { consentRecords } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { FeatureFlagsService } from '../../modules/platform/feature-flags.service.js';

export interface SmsSendResult {
  outcome: 'SENT' | 'SKIPPED' | 'FAILED';
  status: DeliveryStatus;
  provider: string;
  providerMessageId: string | null;
  errorMessage: string | null;
}

@Injectable()
export class BtrcSmsAdapter {
  private readonly logger = new Logger(BtrcSmsAdapter.name);

  constructor(
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(FeatureFlagsService) private readonly featureFlags: FeatureFlagsService,
  ) {}

  async sendSms(input: {
    tenantId: string | null;
    subjectType?: 'CLIENT' | 'CUSTOMER' | 'VISITOR';
    subjectId?: string | null;
    msisdn: string;
    message: string;
  }): Promise<SmsSendResult> {
    const smsEnabled = await this.featureFlags.isEnabled('sms_enabled', input.tenantId);
    if (!smsEnabled) {
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: null,
        errorMessage: 'SKIPPED: sms_enabled feature flag disabled awaiting BTRC Masking Sender ID',
      };
    }

    if (!input.subjectId) {
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: null,
        errorMessage: 'SKIPPED: missing consent subjectId for SMS_OPT_IN check',
      };
    }

    const consent = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({
          granted: consentRecords.granted,
          revokedAt: consentRecords.revokedAt,
        })
        .from(consentRecords)
        .where(
          and(
            eq(consentRecords.subjectType, input.subjectType ?? 'CUSTOMER'),
            eq(consentRecords.subjectId, input.subjectId!),
            eq(consentRecords.consentType, 'SMS_OPT_IN'),
            isNull(consentRecords.revokedAt),
          ),
        )
        .orderBy(desc(consentRecords.recordedAt))
        .limit(1);
      return row ?? null;
    });

    if (!consent || !consent.granted) {
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: null,
        errorMessage: 'SKIPPED: recipient SMS_OPT_IN consent missing or revoked',
      };
    }

    const providerUrl = this.envService.env.SMS_PROVIDER_URL;
    const apiKey = this.envService.env.SMS_API_KEY;
    const senderId = this.envService.env.SMS_SENDER_ID;

    if (!providerUrl || !apiKey || !senderId) {
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: null,
        errorMessage: 'SKIPPED: BTRC A2P SMS credentials or Masking Sender ID not configured',
      };
    }

    try {
      const res = await fetch(providerUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          senderId,
          to: input.msisdn,
          message: input.message,
        }),
        signal: AbortSignal.timeout(this.envService.env.SMS_TIMEOUT_MS),
      });

      if (!res.ok) {
        return {
          outcome: 'FAILED',
          status: 'FAILED',
          provider: 'BTRC_SMS_GATEWAY',
          providerMessageId: null,
          errorMessage: `BTRC SMS aggregator HTTP ${res.status}`,
        };
      }

      const json = (await res.json().catch(() => null)) as { messageId?: string } | null;
      return {
        outcome: 'SENT',
        status: 'SENT',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: json?.messageId ?? `btrc-${Date.now()}`,
        errorMessage: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn({ err: msg }, 'BTRC SMS delivery failed cleanly');
      return {
        outcome: 'FAILED',
        status: 'FAILED',
        provider: 'BTRC_SMS_GATEWAY',
        providerMessageId: null,
        errorMessage: msg.slice(0, 500),
      };
    }
  }
}
