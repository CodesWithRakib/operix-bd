import { describe, expect, it } from 'vitest';
import { parseApiEnv } from './env.schema.js';

describe('@operix/config env validation', () => {
  it('parses defaults cleanly in development', () => {
    const env = parseApiEnv({ NODE_ENV: 'development' });
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5000']);
  });

  it('fails fast in production without DATABASE_URL', () => {
    expect(() => parseApiEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
  });
});
