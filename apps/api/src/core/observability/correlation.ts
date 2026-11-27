import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { HEADER_REQUEST_ID } from '@operix/config';
import { scrubLogText, scrubSensitivePiiAndSecrets } from '@operix/contracts';

export interface RequestCorrelationContext {
  requestId: string;
}

export const correlationStorage = new AsyncLocalStorage<RequestCorrelationContext>();

export function getCorrelationId(): string {
  return correlationStorage.getStore()?.requestId ?? 'system';
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(HEADER_REQUEST_ID);
  const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : randomUUID();
  res.setHeader(HEADER_REQUEST_ID, requestId);
  correlationStorage.run({ requestId }, () => next());
}

export const PINO_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'req.headers["x-api-key"]',
  '*.password',
  '*.passphrase',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.secret',
  '*.encryptedTokenPayload',
  '*.encryptedCredentials',
  '*.credentials',
  '*.apiKey',
  '*.secretKey',
  '*.plaintextKey',
  '*.keyHash',
  '*.backupCodes',
  '*.phone',
  '*.email',
  '*.address',
];

export function scrubPinoPayload(obj: Record<string, unknown>): Record<string, unknown> {
  return scrubSensitivePiiAndSecrets(obj);
}

export function scrubSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const scrubbed = scrubSensitivePiiAndSecrets(event);
  if (typeof scrubbed.message === 'string') {
    (scrubbed as Record<string, unknown>).message = scrubLogText(scrubbed.message);
  }
  return scrubbed;
}
