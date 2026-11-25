import { z } from 'zod';

export const HealthLiveResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  uptimeSeconds: z.number().nonnegative(),
});
export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;

export const ComponentHealthStatusSchema = z.enum(['UP', 'DOWN', 'NOT_CONFIGURED']);
export type ComponentHealthStatus = z.infer<typeof ComponentHealthStatusSchema>;

export const HealthReadyResponseSchema = z.object({
  status: z.enum(['ready', 'degraded']),
  checks: z.object({
    database: ComponentHealthStatusSchema,
    redis: ComponentHealthStatusSchema,
  }),
});
export type HealthReadyResponse = z.infer<typeof HealthReadyResponseSchema>;
