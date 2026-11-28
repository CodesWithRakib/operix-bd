import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { SentryExceptionCaptured } from '@sentry/nestjs';
import type { Response } from 'express';
import { scrubLogText, scrubSensitivePiiAndSecrets, type ErrorCode, type ErrorEnvelope } from '@operix/contracts';
import { getCorrelationId } from '../../core/observability/correlation.js';
import { DomainException } from '../errors/domain.exception.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  @SentryExceptionCaptured()
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const requestId = getCorrelationId();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL_ERROR';
    let message = 'An unexpected internal error occurred.';
    let details: ErrorEnvelope['error']['details'];

    if (exception instanceof DomainException) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
      if (code === 'RATE_LIMITED' && typeof details?.retryAfterSeconds === 'number') {
        res.setHeader('Retry-After', String(details.retryAfterSeconds));
      }
      if (status >= 422) {
        this.logger.warn(
          { requestId, status, code, errMsg: scrubLogText(message), details: scrubSensitivePiiAndSecrets(details) },
          'Domain request rejected',
        );
      }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      message = exception.message;
      code = status === HttpStatus.NOT_FOUND ? 'RESOURCE_NOT_FOUND' : 'VALIDATION_ERROR';
      if (status >= 400) {
        this.logger.warn(
          { requestId, status, code, errMsg: scrubLogText(message) },
          'HTTP request rejected',
        );
      }
    } else {
      const errMsg = exception instanceof Error ? exception.message : String(exception);
      this.logger.error({ requestId, errMsg: scrubLogText(errMsg) }, 'Unhandled API exception');
    }

    const body: ErrorEnvelope = {
      success: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        requestId,
      },
    };

    res.status(status).json(body);
  }
}
