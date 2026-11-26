import { Inject, Injectable } from '@nestjs/common';
import {
  isWithinQuietHours,
  type NotificationChannel,
  type NotificationSeverity,
  type WebPushSubscriptionDto,
} from '@operix/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { notificationPreferences, tenants } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';

export interface ChannelDispatchDecision {
  inAppAllowed: boolean;
  emailAllowed: boolean;
  pushAllowed: boolean;
  withinQuietHours: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string;
  pushSubscription: WebPushSubscriptionDto | null;
}

@Injectable()
export class QuietHoursService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  isSuppressed(input: {
    now?: Date;
    timezone?: string;
    quietHoursStart?: string | null;
    quietHoursEnd?: string | null;
    severity?: NotificationSeverity;
  }): boolean {
    return isWithinQuietHours(input);
  }

  async evaluateUserPolicy(input: {
    userId: string;
    tenantId: string | null;
    category: string;
    severity: NotificationSeverity;
    now?: Date;
  }): Promise<ChannelDispatchDecision> {
    const { prefs, timezone } = await this.tenantDb.withSystemBypass(async (tx) => {
      const prefRows = await tx
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, input.userId),
            inArray(notificationPreferences.category, [input.category, 'GENERAL']),
          ),
        );

      let tz = 'Asia/Dhaka';
      if (input.tenantId) {
        const [t] = await tx
          .select({ timezone: tenants.timezone })
          .from(tenants)
          .where(eq(tenants.id, input.tenantId))
          .limit(1);
        if (t?.timezone) {
          tz = t.timezone;
        }
      }

      return { prefs: prefRows, timezone: tz };
    });

    const exact = prefs.find((p) => p.category === input.category);
    const fallback = prefs.find((p) => p.category === 'GENERAL');
    const chosen = exact ?? fallback;

    const quietStart = chosen?.quietHoursStart
      ? String(chosen.quietHoursStart).slice(0, 5)
      : null;
    const quietEnd = chosen?.quietHoursEnd
      ? String(chosen.quietHoursEnd).slice(0, 5)
      : null;

    const quietActive = isWithinQuietHours({
      now: input.now ?? new Date(),
      timezone,
      quietHoursStart: quietStart,
      quietHoursEnd: quietEnd,
      severity: input.severity,
    });

    const pushSubRaw = (chosen?.pushSubscriptionJson ?? fallback?.pushSubscriptionJson) as
      | WebPushSubscriptionDto
      | null
      | undefined;

    const isCritical = input.severity === 'CRITICAL';
    const inAppEnabled = chosen ? chosen.inAppEnabled : true;
    const emailEnabled = chosen ? chosen.emailEnabled : true;
    const pushEnabled = chosen ? chosen.pushEnabled : false;

    return {
      inAppAllowed: isCritical || inAppEnabled,
      emailAllowed: isCritical || (emailEnabled && !quietActive),
      pushAllowed: isCritical || (pushEnabled && !quietActive),
      withinQuietHours: quietActive,
      quietHoursStart: quietStart,
      quietHoursEnd: quietEnd,
      timezone,
      pushSubscription: pushSubRaw ?? null,
    };
  }

  shouldSuppressChannel(input: {
    channel: NotificationChannel;
    decision: ChannelDispatchDecision;
  }): { suppressed: boolean; reason: string | null } {
    if (input.channel === 'IN_APP' && !input.decision.inAppAllowed) {
      return { suppressed: true, reason: 'Disabled by user IN_APP preference' };
    }
    if (input.channel === 'EMAIL' && !input.decision.emailAllowed) {
      return {
        suppressed: true,
        reason: input.decision.withinQuietHours
          ? `Suppressed during quiet hours (${input.decision.quietHoursStart}-${input.decision.quietHoursEnd} ${input.decision.timezone})`
          : 'Disabled by user EMAIL preference',
      };
    }
    if (input.channel === 'WEB_PUSH' && !input.decision.pushAllowed) {
      return {
        suppressed: true,
        reason: input.decision.withinQuietHours
          ? `Suppressed during quiet hours (${input.decision.quietHoursStart}-${input.decision.quietHoursEnd} ${input.decision.timezone})`
          : 'Disabled by user WEB_PUSH preference',
      };
    }
    return { suppressed: false, reason: null };
  }
}
