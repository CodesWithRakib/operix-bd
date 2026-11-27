import type { OffsetPaginationQuery } from '@operix/contracts';

/**
 * Builds query string parameters for offset-paginated endpoints (`page`, `limit`,
 * `search`, `sortBy`, `sortOrder`) alongside domain-specific filters.
 */
export function buildOffsetQueryString(
  params: Partial<OffsetPaginationQuery> & Record<string, string | number | boolean | undefined | null>,
): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (typeof value === 'string') {
      const trimmed = key === 'search' ? value.trim() : value;
      if (trimmed) {
        qs.set(key, trimmed);
      }
      continue;
    }
    qs.set(key, String(value));
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}
