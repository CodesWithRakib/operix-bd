import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CourierWebhookProviderSchema } from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { Public } from '../access-control/auth.decorators.js';
import { CourierService } from './courier.service.js';

@ApiTags('Courier Webhooks')
@Controller('webhooks/courier')
export class CourierWebhooksController {
  constructor(@Inject(CourierService) private readonly courierService: CourierService) {}

  @Public()
  @Post(':provider')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ingest courier status webhooks (Steadfast/Pathao/RedX/Paperfly) idempotently (API-153)',
  })
  async receiveCourierWebhook(
    @Param('provider') providerRaw: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | undefined>,
  ) {
    const parsed = CourierWebhookProviderSchema.safeParse(providerRaw.trim().toLowerCase());
    if (!parsed.success) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Unsupported courier webhook provider: ${providerRaw}`,
      );
    }

    const rawBody =
      req.rawBody ??
      (Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body ?? {}), 'utf8'));

    const parsedBody =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    return this.courierService.ingestCourierWebhook({
      provider: parsed.data,
      rawBody,
      headers,
      parsedBody,
      ipAddress: req.ip || null,
      userAgent: headers['user-agent'] ?? null,
    });
  }
}
