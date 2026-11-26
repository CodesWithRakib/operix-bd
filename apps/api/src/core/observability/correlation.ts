import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { HEADER_REQUEST_ID } from '@operix/config';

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
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.secret',
  '*.encryptedTokenPayload',
  '*.encryptedCredentials',
  '*.credentials',
  '*.apiKey',
  '*.secretKey',
];
