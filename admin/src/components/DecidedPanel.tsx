import type { ReactNode } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { shortId } from "../pages/kyc/logic";
import { ListTabs } from "./ListTabs";

const PAGE = 50;

export interface DecidedTab<S extends string> {
  value: S;
  label: string;
  empty: string;
}

interface DecidedPanelProps<S extends string, Row> {
  title: string;
  tabs: ReadonlyArray<DecidedTab<S>>;
  /** Start of the query key; the page invalidates it after a decision. */
  queryKey: readonly string[];
  load: (status: S, limit: number, offset: number) => Promise<Row[]>;
  rowId: (row: Row) => string;
  headers: (status: S) => string[];
  cells: (row: Row, status: S) => ReactNode;
  describeError: (err: unknown) => string;
}

/**
 * What was already decided, under a review queue: one tab per outcome, newest decision first.
 * It never opens an ID image or a certificate: those stay behind the audited button in the queue.
 */
export function DecidedPanel<S extends string, Row>({
  title,
  tabs,
  queryKey,
  load,
  rowId,
  headers,
  cells,
  describeError,
}: DecidedPanelProps<S, Row>) {
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.value === params.get("decided")) ?? tabs[0];
  const status = tab.value;

  const list = useInfiniteQuery({
    queryKey: [...queryKey, status],
    queryFn: ({ pageParam }) => load(status, PAGE, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length === PAGE ? pages.length * PAGE : undefined),
    refetchInterval: 60_000,
  });
  // A decision made between two pages moves a row to the next one: show it once.
  const rows = [...new Map(list.data?.pages.flat().map((r) => [rowId(r), r])).values()];

  return (
    <section className="panel" aria-label={title}>
      <div className="panel-bar">
        <h2 style={{ margin: 0, fontSize: "1.05rem", color: "var(--color-ink)" }}>{title}</h2>
        <span>newest decision first</span>
      </div>
      <ListTabs
        tabs={tabs}
        value={status}
        count={list.data && `${rows.length}${list.hasNextPage ? "+" : ""}`}
        onChange={(next) => setParams(next === tabs[0].value ? {} : { decided: next })}
        onShowEveryone={() => undefined}
      />
      {list.isError && (
        <p role="alert" className="panel-line">
          {describeError(list.error)}
        </p>
      )}
      {list.isLoading ? (
        <p className="panel-line">Loading…</p>
      ) : list.data && rows.length === 0 ? (
        <p className="panel-line">{tab.empty}</p>
      ) : rows.length > 0 ? (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                {headers(status).map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={rowId(r)}>{cells(r, status)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {list.hasNextPage && (
        <div className="panel-foot">
          <span>Showing {rows.length}</span>
          <button
            type="button"
            className="btn btn-outline"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </section>
  );
}

/** A person's name, linked to their page; the end of the id once they are hidden or suspended. */
export function PersonLink({ id, name }: { id: string; name?: string | null }) {
  return (
    <Link to={`/admin/users/${id}`} title={id}>
      {name ?? `…${shortId(id)}`}
    </Link>
  );
}
