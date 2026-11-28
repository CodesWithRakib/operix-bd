import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { DeliveryStatus } from '@operix/contracts';
import nodemailer, { type Transporter } from 'nodemailer';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { MailerService } from '../../core/mailer/mailer.module.js';

export interface EmailSendResult {
  status: DeliveryStatus;
  provider: string;
  providerMessageId: string | null;
  errorMessage: string | null;
}

@Injectable()
export class EmailAdapter implements OnModuleDestroy {
  private readonly logger = new Logger(EmailAdapter.name);
  private readonly sentTestBuffer: Array<{ to: string; subject: string; html: string; text: string }> = [];
  private customTransporter: Transporter | null = null;
  private readonly defaultTransporter: Transporter;

  constructor(
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(MailerService) private readonly mailerService: MailerService,
  ) {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = envService.env;
    this.defaultTransporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      ...(SMTP_USER && SMTP_PASS ? { auth: { user: SMTP_USER, pass: SMTP_PASS } } : {}),
    });
  }

  /**
   * Allows integration tests (e.g. TEST-088 SMTP crash isolation) to inject a failing or mock transport.
   */
  setTransportForTest(transporter: Transporter | null): void {
    this.customTransporter = transporter;
  }

  getTestSentMessages(): ReadonlyArray<{ to: string; subject: string; html: string; text: string }> {
    return this.sentTestBuffer;
  }

  async sendEmail(input: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<EmailSendResult> {
    const providerName =
      this.envService.env.SMTP_HOST === 'localhost' ? 'MAILPIT_SMTP' : 'SMTP_EMAIL';

    if (this.envService.env.NODE_ENV === 'test' && !this.customTransporter) {
      this.sentTestBuffer.push({
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
      await this.mailerService.sendMail(input);
      return {
        status: 'SENT',
        provider: providerName,
        providerMessageId: `test-mail-${Date.now()}`,
        errorMessage: null,
      };
    }

    const activeTransport = this.customTransporter ?? this.defaultTransporter;
    try {
      const info = (await activeTransport.sendMail({
        from: this.envService.env.EMAIL_FROM,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html,
      })) as { messageId?: string } | undefined;

      return {
        status: 'SENT',
        provider: providerName,
        providerMessageId: typeof info?.messageId === 'string' ? info.messageId : null,
        errorMessage: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        { to: input.to, subject: input.subject, err: message },
        'Transactional notification email delivery failed; isolated from caller transaction',
      );
      return {
        status: 'FAILED',
        provider: providerName,
        providerMessageId: null,
        errorMessage: message.slice(0, 500),
      };
    }
  }

  onModuleDestroy(): void {
    this.defaultTransporter.close();
  }
}
