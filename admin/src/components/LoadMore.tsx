interface LoadMoreProps {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; fetchNextPage: () => unknown };
  /** What is loaded so far, e.g. "Showing the newest 100". */
  children: string;
}

/** The foot of a list that has older rows. Nothing once everything is loaded. */
export function LoadMore({ query, children }: LoadMoreProps) {
  if (!query.hasNextPage) return null;
  return (
    <div className="panel-foot">
      {query.isFetchNextPageError ? <span role="alert">Couldn&apos;t load more. Try again.</span> : <span>{children}</span>}
      <button type="button" className="btn btn-outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
        {query.isFetchingNextPage ? "Loading…" : "Load more"}
      </button>
    </div>
  );
}
