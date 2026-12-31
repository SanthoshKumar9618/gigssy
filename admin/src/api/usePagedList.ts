import { useInfiniteQuery, type InfiniteData, type QueryClient, type QueryKey } from "@tanstack/react-query";

interface PagedListOptions<Page, Row> {
  queryKey: QueryKey;
  pageSize: number;
  load: (limit: number, offset: number) => Promise<Page>;
  /** The rows inside one answer; an answer that is a plain list needs `(rows) => rows`. */
  rowsOf: (page: Page) => Row[];
  rowId: (row: Row) => string | number;
  refetchInterval?: number;
}

/**
 * A list that loads one page at a time ("Load more"). A full page means there may be more. A refresh
 * reads every loaded page again, from the first.
 */
export function usePagedList<Page, Row>({
  queryKey,
  pageSize,
  load,
  rowsOf,
  rowId,
  refetchInterval,
}: PagedListOptions<Page, Row>) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => load(pageSize, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (rowsOf(last).length >= pageSize ? pages.length * pageSize : undefined),
    refetchInterval,
  });
  // Something new between two loads moves a row to the next page: show it once.
  const rows = [...new Map(query.data?.pages.flatMap(rowsOf).map((r) => [rowId(r), r])).values()];
  return {
    query,
    rows,
    first: query.data?.pages[0],
    /** "100+" while there is more to load; undefined until the first answer. */
    count: query.data && `${rows.length}${query.hasNextPage ? "+" : ""}`,
  };
}

/** Takes a decided row off a loaded list at once; the caller then refreshes the list. */
export function changePages<Page>(client: QueryClient, queryKey: QueryKey, change: (page: Page) => Page) {
  client.setQueryData<InfiniteData<Page>>(queryKey, (old) => old && { ...old, pages: old.pages.map(change) });
}
