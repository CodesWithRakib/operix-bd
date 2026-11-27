'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DataTableSortOrder, DataTableSortingProps } from '@operix/ui';

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

export function useTableQueryState(options?: {
  initialPage?: number;
  initialSortBy?: string;
  initialSortOrder?: DataTableSortOrder;
}) {
  const [page, setPage] = useState(options?.initialPage ?? 1);
  const [search, setSearchRaw] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const [sortBy, setSortBy] = useState<string | undefined>(options?.initialSortBy);
  const [sortOrder, setSortOrder] = useState<DataTableSortOrder>(
    options?.initialSortOrder ?? 'desc',
  );

  const setSearch = useCallback((next: string) => {
    setSearchRaw(next);
    setPage(1);
  }, []);

  const onSortChange = useCallback((nextSortBy: string, nextSortOrder: DataTableSortOrder) => {
    setSortBy(nextSortBy);
    setSortOrder(nextSortOrder);
    setPage(1);
  }, []);

  const sorting: DataTableSortingProps = {
    sortBy,
    sortOrder,
    onSortChange,
  };

  return {
    page,
    setPage,
    search,
    debouncedSearch,
    setSearch,
    sortBy,
    sortOrder,
    sorting,
  };
}
