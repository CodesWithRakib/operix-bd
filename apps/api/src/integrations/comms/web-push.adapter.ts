import { createSign } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DeliveryStatus, WebPushSubscriptionDto } from '@operix/contracts';
import { ApiEnvService } from '../../core/config/core-config.module.js';

export interface WebPushResult {
  outcome: 'SENT' | 'SKIPPED' | 'FAILED';
  status: DeliveryStatus;
  provider: string;
  providerMessageId: string | null;
  errorMessage: string | null;
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

@Injectable()
export class WebPushAdapter {
  private readonly logger = new Logger(WebPushAdapter.name);

  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {}

  async sendPush(input: {
    subscription: WebPushSubscriptionDto | null;
    title: string;
    body: string;
    actionUrl?: string | null;
  }): Promise<WebPushResult> {
    if (!input.subscription) {
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'WEB_PUSH_VAPID',
        providerMessageId: null,
        errorMessage: 'SKIPPED: user has no registered Web Push subscription',
      };
    }

    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, NODE_ENV } = this.envService.env;
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
      if (NODE_ENV === 'test') {
        return {
          outcome: 'SENT',
          status: 'SENT',
          provider: 'WEB_PUSH_VAPID',
          providerMessageId: `test-push-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        outcome: 'SKIPPED',
        status: 'UNKNOWN',
        provider: 'WEB_PUSH_VAPID',
        providerMessageId: null,
        errorMessage: 'SKIPPED: VAPID keys not configured',
      };
    }

    try {
      const origin = new URL(input.subscription.endpoint).origin;
      const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
      const claims = toBase64Url(
        JSON.stringify({
          aud: origin,
          exp: Math.floor(Date.now() / 1000) + 12 * 3600,
          sub: VAPID_SUBJECT,
        }),
      );
      const unsigned = `${header}.${claims}`;
      const signer = createSign('SHA256');
      signer.update(unsigned);
      signer.end();
      const sig = toBase64Url(signer.sign({ key: VAPID_PRIVATE_KEY, dsaEncoding: 'ieee-p1363' }));
      const jwt = `${unsigned}.${sig}`;

      const res = await fetch(input.subscription.endpoint, {
        method: 'POST',
        headers: {
          TTL: '60',
          Authorization: `vapid t=${jwt}, k=${VAPID_PUBLIC_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          title: input.title,
          body: input.body,
          actionUrl: input.actionUrl ?? null,
        }),
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) {
        return {
          outcome: 'FAILED',
          status: 'FAILED',
          provider: 'WEB_PUSH_VAPID',
          providerMessageId: null,
          errorMessage: `Web Push endpoint HTTP ${res.status}`,
        };
      }

      return {
        outcome: 'SENT',
        status: 'SENT',
        provider: 'WEB_PUSH_VAPID',
        providerMessageId: `push-${Date.now()}`,
        errorMessage: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn({ err: msg }, 'Web Push dispatch failed cleanly');
      return {
        outcome: 'FAILED',
        status: 'FAILED',
        provider: 'WEB_PUSH_VAPID',
        providerMessageId: null,
        errorMessage: msg.slice(0, 500),
      };
    }
  }
}
