import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { WebhookProviderParamSchema } from '@operix/contracts';
import type { Request, Response } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { Public } from '../access-control/auth.decorators.js';
import { WebhooksService } from './webhooks.service.js';

function assertWebhookProvider(raw: string): string {
  const parsed = WebhookProviderParamSchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new DomainException('VALIDATION_ERROR', `Unsupported webhook provider: ${raw}`);
  }
  return parsed.data;
}

@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(@Inject(WebhooksService) private readonly webhooksService: WebhooksService) {}

  @Public()
  // Meta sends the GET handshake and the POST events to one callback URL (`/events`).
  @Get([':provider/events', ':provider/verify'])
  @ApiOperation({ summary: 'Meta Webhook subscription handshake verification (API-045)' })
  verifyWebhook(
    @Param('provider') providerRaw: string,
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') verifyToken: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() res: Response,
  ): void {
    assertWebhookProvider(providerRaw);
    const echoed = this.webhooksService.verifyChallenge({ mode, verifyToken, challenge });
    res.status(200).type('text/plain').send(echoed);
  }

  @Public()
  @Post(':provider/events')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Verify raw-body X-Hub-Signature-256, deduplicate & queue webhook events (API-046)',
  })
  async receiveWebhookEvents(
    @Param('provider') providerRaw: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    const providerParam = assertWebhookProvider(providerRaw);
    const rawBody =
      req.rawBody ??
      (Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body ?? {}), 'utf8'));

    const signatureHeader = req.header('x-hub-signature-256');
    const userAgent = req.header('user-agent') ?? null;

    return this.webhooksService.ingestMetaEvents({
      providerParam,
      rawBody,
      signatureHeader,
      parsedBody: req.body,
      ipAddress: req.ip || null,
      userAgent,
    });
  }
}
