import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  Global,
  Inject,
  Injectable,
  Module,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import { and, eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { catchError, from, mergeMap, of, throwError, type Observable } from 'rxjs';
import { DomainException } from '../../common/errors/domain.exception.js';
import { idempotencyKeys } from '../database/schema/index.js';
import { TenantDbService } from '../database/tenant-db.service.js';

export const IDEMPOTENT_METADATA_KEY = 'operix:idempotent';
export const Idempotent = () => SetMetadata(IDEMPOTENT_METADATA_KEY, true);

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

export function hashRequestPayload(body: unknown): string {
  const canonical = JSON.stringify(body ?? {});
  return createHash('sha256').update(canonical).digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async begin(params: {
    tenantId: string | null;
    userId: string | null;
    routeKey: string;
    key: string;
    requestHash: string;
  }): Promise<
    | { action: 'EXECUTE' }
    | { action: 'REPLAY'; responseStatus: number; responseBody: unknown }
  > {
    const scopeTenant = params.tenantId ?? ZERO_UUID;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const inserted = await tx
        .insert(idempotencyKeys)
        .values({
          tenantId: params.tenantId,
          userId: params.userId,
          routeKey: params.routeKey,
          idempotencyKey: params.key,
          requestHash: params.requestHash,
          status: 'PROCESSING',
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        })
        .onConflictDoNothing()
        .returning({ id: idempotencyKeys.id });

      if (inserted.length > 0) {
        return { action: 'EXECUTE' as const };
      }

      const [existing] = await tx
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            sql`COALESCE(${idempotencyKeys.tenantId}, ${ZERO_UUID}::uuid) = ${scopeTenant}::uuid`,
            eq(idempotencyKeys.routeKey, params.routeKey),
            eq(idempotencyKeys.idempotencyKey, params.key),
          ),
        )
        .limit(1);

      if (!existing) {
        return { action: 'EXECUTE' as const };
      }

      if (existing.requestHash !== params.requestHash) {
        throw new DomainException(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was reused with a different request payload.',
        );
      }

      if (existing.status === 'COMPLETED' && existing.responseStatus) {
        return {
          action: 'REPLAY' as const,
          responseStatus: existing.responseStatus,
          responseBody: existing.responseBody,
        };
      }

      throw new DomainException(
        'IDEMPOTENCY_CONFLICT',
        'A request with this Idempotency-Key is currently in progress.',
      );
    });
  }

  async complete(params: {
    tenantId: string | null;
    routeKey: string;
    key: string;
    responseStatus: number;
    responseBody: unknown;
  }): Promise<void> {
    const scopeTenant = params.tenantId ?? ZERO_UUID;
    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .update(idempotencyKeys)
        .set({
          status: 'COMPLETED',
          responseStatus: params.responseStatus,
          responseBody: params.responseBody,
        })
        .where(
          and(
            sql`COALESCE(${idempotencyKeys.tenantId}, ${ZERO_UUID}::uuid) = ${scopeTenant}::uuid`,
            eq(idempotencyKeys.routeKey, params.routeKey),
            eq(idempotencyKeys.idempotencyKey, params.key),
          ),
        );
    });
  }

  async abort(params: { tenantId: string | null; routeKey: string; key: string }): Promise<void> {
    const scopeTenant = params.tenantId ?? ZERO_UUID;
    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .delete(idempotencyKeys)
        .where(
          and(
            sql`COALESCE(${idempotencyKeys.tenantId}, ${ZERO_UUID}::uuid) = ${scopeTenant}::uuid`,
            eq(idempotencyKeys.routeKey, params.routeKey),
            eq(idempotencyKeys.idempotencyKey, params.key),
            eq(idempotencyKeys.status, 'PROCESSING'),
          ),
        );
    });
  }
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdempotencyService) private readonly idempotencyService: IdempotencyService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const isIdempotent = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!isIdempotent) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const key = req.header(HEADER_IDEMPOTENCY_KEY)?.trim();

    if (!key) {
      throw new DomainException('VALIDATION_ERROR', 'Idempotency-Key header is required.', {
        fieldErrors: { [HEADER_IDEMPOTENCY_KEY]: ['Header is required for this operation'] },
      });
    }

    const routeKey = `${req.method}:${req.baseUrl}${req.path}`;
    const tenantId = req.header('x-tenant-id')?.trim() || null;
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const payloadToHash =
      req.body !== undefined
        ? req.body
        : Buffer.isBuffer(rawBody)
          ? rawBody.toString('utf8')
          : {};
    const requestHash = hashRequestPayload(payloadToHash);

    const decision = await this.idempotencyService.begin({
      tenantId,
      userId: null,
      routeKey,
      key,
      requestHash,
    });

    if (decision.action === 'REPLAY') {
      res.status(decision.responseStatus);
      return of(decision.responseBody);
    }

    return next.handle().pipe(
      mergeMap(async (body: unknown) => {
        await this.idempotencyService.complete({
          tenantId,
          routeKey,
          key,
          responseStatus: res.statusCode || 200,
          responseBody: body,
        });
        return body;
      }),
      catchError((err: unknown) =>
        from(this.idempotencyService.abort({ tenantId, routeKey, key })).pipe(
          mergeMap(() => throwError(() => err)),
        ),
      ),
    );
  }
}

@Global()
@Module({
  providers: [IdempotencyService, IdempotencyInterceptor],
  exports: [IdempotencyService, IdempotencyInterceptor],
})
export class IdempotencyModule {}
