import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import type { OffsetPaginationMetaSchema, CursorPaginationMetaSchema, PaginatedEnvelope, SuccessEnvelope } from '@operix/contracts';
import type { z } from 'zod';
import { getCorrelationId } from '../../core/observability/correlation.js';

export type PaginationMeta =
  | z.infer<typeof OffsetPaginationMetaSchema>
  | z.infer<typeof CursorPaginationMetaSchema>;

export class PaginatedResult<T> {
  constructor(
    readonly data: T[],
    readonly pagination: PaginationMeta,
  ) {}
}

@Injectable()
export class ResponseEnvelopeInterceptor<T>
  implements NestInterceptor<T | PaginatedResult<T>, SuccessEnvelope<T> | PaginatedEnvelope<T>>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T | PaginatedResult<T>>,
  ): Observable<SuccessEnvelope<T> | PaginatedEnvelope<T>> {
    if (context.getType() !== 'http') {
      return next.handle() as Observable<SuccessEnvelope<T> | PaginatedEnvelope<T>>;
    }

    return next.handle().pipe(
      map((payload) => {
        const metaBase = {
          requestId: getCorrelationId(),
          timestamp: new Date().toISOString(),
        };

        if (payload instanceof PaginatedResult) {
          return {
            success: true as const,
            data: payload.data,
            meta: {
              ...metaBase,
              pagination: payload.pagination,
            },
          };
        }

        return {
          success: true as const,
          data: payload,
          meta: metaBase,
        };
      }),
    );
  }
}
