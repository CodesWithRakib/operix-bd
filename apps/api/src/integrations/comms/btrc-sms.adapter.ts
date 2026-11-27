import { Inject, Injectable, Logger } from '@nestjs/common';
import { parseSmsTrapNumbers, sendBulkSmsBd, SMS_GATEWAY_PROVIDER } from '@operix/config';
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

    const env = this.envService.env;
    const result = await sendBulkSmsBd(
      {
        url: providerUrl,
        apiKey,
        senderId,
        timeoutMs: env.SMS_TIMEOUT_MS,
        safeMode: env.SMS_DEV_SAFE_MODE,
        trapNumbers: parseSmsTrapNumbers(env.SMS_DEV_TRAP_NUMBERS),
      },
      { to: input.msisdn, message: input.message },
    );
    if (result.outcome === 'FAILED') {
      this.logger.warn({ err: result.errorMessage }, 'SMS delivery failed');
    }
    return {
      outcome: result.outcome,
      status: result.outcome === 'SENT' ? 'SENT' : result.outcome === 'SKIPPED' ? 'UNKNOWN' : 'FAILED',
      provider: SMS_GATEWAY_PROVIDER,
      providerMessageId: result.providerMessageId,
      errorMessage: result.errorMessage,
    };
  }
}
