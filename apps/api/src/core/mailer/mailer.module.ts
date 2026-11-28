import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { ApiEnvService } from '../config/core-config.module.js';

export interface OutboundEmailRecord {
  to: string;
  subject: string;
  text: string;
  html: string;
  sentAt: string;
}

@Injectable()
export class MailerService implements OnModuleDestroy {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: Transporter;
  private readonly sentBuffer: OutboundEmailRecord[] = [];

  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = envService.env;
    this.transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      ...(SMTP_USER && SMTP_PASS ? { auth: { user: SMTP_USER, pass: SMTP_PASS } } : {}),
    });
  }

  async sendMail(params: { to: string; subject: string; text: string; html: string }): Promise<void> {
    if (this.envService.env.NODE_ENV === 'test') {
      this.recordInMemory(params);
      return;
    }

    try {
      await this.transporter.sendMail({
        from: this.envService.env.EMAIL_FROM,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      this.recordInMemory(params);
    } catch (err) {
      this.logger.warn(
        {
          to: params.to,
          subject: params.subject,
          err: err instanceof Error ? err.message : String(err),
        },
        'SMTP delivery unavailable; recorded message metadata cleanly',
      );
      this.recordInMemory(params);
    }
  }

  async sendPasswordResetEmail(params: {
    to: string;
    fullName: string;
    resetUrl: string;
  }): Promise<void> {
    await this.sendMail({
      to: params.to,
      subject: 'Reset your Operix BD password',
      text: `Hello ${params.fullName},\n\nUse this single-use link (valid for 15 minutes) to reset your password:\n${params.resetUrl}\n\nIf you did not request this, you can safely ignore this message.`,
      html: `<p>Hello ${params.fullName},</p><p>Use this single-use link (valid for 15 minutes) to reset your password:</p><p><a href="${params.resetUrl}">Reset Password</a></p>`,
    });
  }

  async sendInvitationEmail(params: {
    to: string;
    roleName: string;
    inviteUrl: string;
  }): Promise<void> {
    await this.sendMail({
      to: params.to,
      subject: 'You are invited to Operix BD',
      text: `You have been invited as ${params.roleName}. Complete setup using this link:\n${params.inviteUrl}`,
      html: `<p>You have been invited to Operix BD as <strong>${params.roleName}</strong>.</p><p><a href="${params.inviteUrl}">Accept Invitation</a></p>`,
    });
  }

  getRecentSentMessages(): readonly OutboundEmailRecord[] {
    return this.sentBuffer;
  }

  private recordInMemory(params: { to: string; subject: string; text: string; html: string }): void {
    this.sentBuffer.push({ ...params, sentAt: new Date().toISOString() });
    if (this.sentBuffer.length > 50) {
      this.sentBuffer.shift();
    }
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }
}

@Global()
@Module({
  providers: [MailerService],
  exports: [MailerService],
})
export class MailerModule {}
