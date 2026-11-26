import { Inject, Injectable } from '@nestjs/common';
import {
  assertPiiSafePreview,
  renderNotificationTemplate,
  type NotificationChannel,
} from '@operix/contracts';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { notificationTemplates } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';

@Injectable()
export class TemplateRendererService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async render(input: {
    tenantId: string | null;
    eventKey: string;
    channel: NotificationChannel;
    locale: 'en' | 'bn';
    vars: Record<string, string | number | boolean | null | undefined>;
    fallbackSubject?: string | null;
    fallbackBody: string;
  }): Promise<{ subject: string | null; body: string; htmlBody: string | null }> {
    const candidates = await this.tenantDb.withSystemBypass(async (tx) =>
      tx
        .select()
        .from(notificationTemplates)
        .where(
          and(
            eq(notificationTemplates.eventKey, input.eventKey),
            eq(notificationTemplates.channel, input.channel),
            eq(notificationTemplates.isActive, true),
            inArray(notificationTemplates.locale, [input.locale, 'en']),
            input.tenantId
              ? or(
                  eq(notificationTemplates.tenantId, input.tenantId),
                  isNull(notificationTemplates.tenantId),
                )
              : isNull(notificationTemplates.tenantId),
          ),
        ),
    );

    const chosen =
      candidates.find((t) => t.tenantId === input.tenantId && t.locale === input.locale) ??
      candidates.find((t) => t.tenantId === null && t.locale === input.locale) ??
      candidates.find((t) => t.tenantId === input.tenantId && t.locale === 'en') ??
      candidates.find((t) => t.tenantId === null && t.locale === 'en') ??
      null;

    const subjectTemplate = chosen ? chosen.subject : (input.fallbackSubject ?? null);
    const bodyTemplate = chosen ? chosen.bodyTemplate : input.fallbackBody;

    assertPiiSafePreview({
      channel: input.channel,
      subject: subjectTemplate,
      bodyTemplate,
    });

    const renderedSubject = subjectTemplate
      ? renderNotificationTemplate({
          template: subjectTemplate,
          vars: input.vars,
          escapeHtmlValues: false,
        })
      : null;

    if (input.channel === 'EMAIL') {
      const htmlBody = renderNotificationTemplate({
        template: bodyTemplate,
        vars: input.vars,
        escapeHtmlValues: true,
      });
      const textBody = htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return {
        subject: renderedSubject,
        body: textBody,
        htmlBody,
      };
    }

    const plainBody = renderNotificationTemplate({
      template: bodyTemplate,
      vars: input.vars,
      escapeHtmlValues: false,
    });

    return {
      subject: renderedSubject,
      body: plainBody,
      htmlBody: null,
    };
  }
}
