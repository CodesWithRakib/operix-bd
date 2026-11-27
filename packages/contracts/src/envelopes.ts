import { z } from 'zod';
import { ErrorCodeSchema } from './errors.js';

export const ResponseMetaSchema = z.object({
  requestId: z.string(),
  timestamp: z.string().datetime(),
});

export type ResponseMeta = z.infer<typeof ResponseMetaSchema>;

export const OffsetPaginationMetaSchema = z.object({
  type: z.literal('offset'),
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});
export type OffsetPaginationMeta = z.infer<typeof OffsetPaginationMetaSchema>;

export const CursorPaginationMetaSchema = z.object({
  type: z.literal('cursor'),
  limit: z.number().int().min(1).max(100),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export type CursorPaginationMeta = z.infer<typeof CursorPaginationMetaSchema>;

export const OffsetPaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().max(64).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().max(200).optional(),
});

export type OffsetPaginationQuery = z.infer<typeof OffsetPaginationQuerySchema>;

export const CursorPaginationQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  direction: z.enum(['forward', 'backward']).default('backward'),
});

export type CursorPaginationQuery = z.infer<typeof CursorPaginationQuerySchema>;

export function createSuccessEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    success: z.literal(true),
    data: dataSchema,
    meta: ResponseMetaSchema,
  });
}

export const ErrorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z
      .object({
        fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
      })
      .catchall(z.unknown())
      .optional(),
    requestId: z.string(),
  }),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta: ResponseMeta;
}

export interface PaginatedEnvelope<T> {
  success: true;
  data: T[];
  meta: ResponseMeta & {
    pagination: z.infer<typeof OffsetPaginationMetaSchema> | z.infer<typeof CursorPaginationMetaSchema>;
  };
}
