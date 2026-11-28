import { Controller, Get, HttpStatus, Inject, NotFoundException, Post, Body, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Public } from '../access-control/auth.decorators.js';
import { HealthService } from './health.service.js';

const EchoCheckSchema = z.object({
  message: z.string().min(2),
});

@ApiTags('Health')
@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe', operationId: 'API-HEALTH-LIVE' })
  live() {
    return this.healthService.getLive();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe checking DB and Redis', operationId: 'API-HEALTH-READY' })
  async ready(@Res({ passthrough: true }) res: Response) {
    const { ready, payload } = await this.healthService.getReady();
    if (!ready) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return payload;
  }

  @Post('echo-validate')
  @ApiOperation({ summary: 'Contract validation smoke endpoint (non-production verification)' })
  echoValidate(@Body(new ZodValidationPipe(EchoCheckSchema)) body: z.infer<typeof EchoCheckSchema>) {
    return { received: body.message };
  }

  @Get('debug-sentry')
  @ApiOperation({ summary: 'Trigger intentional unhandled exception to verify Sentry capture (non-production only)' })
  debugSentry(): never {
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException();
    }
    throw new Error('My first Sentry error!');
  }
}
