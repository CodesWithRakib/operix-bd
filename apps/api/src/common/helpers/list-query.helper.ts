import { asc, desc, type AnyColumn, type SQL, type SQLWrapper } from 'drizzle-orm';

export type SortDirection = 'asc' | 'desc';

/**
 * Resolves a Drizzle ORDER BY list from an explicit column whitelist so user-controlled
 * `sortBy` parameters can only order by permitted columns and fall back deterministically.
 */
export function resolveSortOrder(
  columns: Record<string, AnyColumn | SQLWrapper>,
  sortBy?: string,
  sortOrder: SortDirection = 'desc',
  ...fallback: SQL[]
): SQL[] {
  const target = sortBy ? columns[sortBy] : undefined;
  if (!target) {
    return fallback;
  }
  const primary = sortOrder === 'asc' ? asc(target) : desc(target);
  return fallback.length > 0 ? [primary, ...fallback] : [primary];
}

export function buildSearchPattern(search?: string): string | null {
  const trimmed = search?.trim();
  return trimmed ? `%${trimmed}%` : null;
}

export function buildPaginationMeta(page: number, limit: number, total: number) {
  return {
    type: 'offset' as const,
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}
