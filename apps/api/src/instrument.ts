import * as Sentry from '@sentry/nestjs';
import { scrubSentryEvent } from './core/observability/correlation.js';

const dsn = process.env.SENTRY_DSN?.trim();
const nodeEnv = process.env.NODE_ENV ?? 'development';

if (dsn && nodeEnv !== 'test') {
  Sentry.init({
    dsn,
    environment: nodeEnv,
    beforeSend(event) {
      return scrubSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
    },
  });
}
