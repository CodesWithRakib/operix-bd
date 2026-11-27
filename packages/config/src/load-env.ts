import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Loads `.env.local` and `.env` walking upward from `process.cwd()` to the monorepo root.
 * Preserves variables already present in `process.env` and skips during test runs.
 */
export function loadWorkspaceEnv(): void {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return;
  }
  if (typeof process.loadEnvFile !== 'function') {
    return;
  }

  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    for (const filename of ['.env.local', '.env']) {
      const candidate = resolve(dir, filename);
      if (existsSync(candidate)) {
        process.loadEnvFile(candidate);
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
}

loadWorkspaceEnv();
