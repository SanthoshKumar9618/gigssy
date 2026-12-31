import { useState } from "react";
import { Plug, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { WebhookEvent } from "../api/types";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { webhookMatches, webhookProblem, webhookTone } from "./payments/logic";
import { toTheSecond } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can see the webhook log.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

const PAGE = 200;
const TABS = [
  { value: "all", label: "All" },
  { value: "problems", label: "Problems" },
] as const;

/** F3.5: what the payment gateway told us. A bad signature is logged but never acted on. */
export function WebhooksPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("show") === "problems" ? "problems" : "all";
  const [search, setSearch] = useState("");

  const { query: hooks, rows: all, count } = usePagedList({
    queryKey: ["admin", "webhooks", tab],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.listWebhooks(tab === "problems", limit, offset),
    rowsOf: (page) => page,
    rowId: (w) => w.id,
  });
  const rows = all.filter((w) => webhookMatches(w, search));

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Plug} title="Webhook log">
          Every call from the payment gateway, checked by its signature. Each event ID is stored once, so a repeat is ignored and doesn't
          show here.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void hooks.refetch()} disabled={hooks.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div className="panel">
        <ListTabs
          tabs={TABS}
          value={tab}
          count={count}
          onChange={(next) => setParams(next === "all" ? {} : { show: next })}
          onShowEveryone={() => undefined}
        />
        <div className="panel-bar">
          <input
            type="search"
            aria-label="Event or event ID"
            placeholder="Event or event ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
          />
          {hooks.data && (
            <span>
              {rows.length} {rows.length === 1 ? "event" : "events"}
            </span>
          )}
        </div>
        {hooks.isError ? (
          <p role="alert" className="panel-line">
            {describeError(hooks.error)}
          </p>
        ) : hooks.isLoading ? (
          <p className="panel-line">Loading webhooks…</p>
        ) : all.length === 0 ? (
          <p className="panel-line">{tab === "problems" ? "No webhook problems." : "No webhooks received yet."}</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">Nothing in this list matches “{search.trim()}”.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Gateway</th>
                  <th>Event</th>
                  <th>Event ID</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((w) => (
                  <tr key={w.id}>
                    <td className="mono">{toTheSecond(w.received_at)}</td>
                    <td>{w.gateway}</td>
                    <td className="mono">{w.event_type}</td>
                    <td className="mono">{w.event_id}</td>
                    <td>
                      <WebhookResult w={w} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={hooks}>{`Showing and searching the newest ${all.length}`}</LoadMore>
      </div>
    </div>
  );
}

/** A long error is a sentence, not a badge. */
function WebhookResult({ w }: { w: WebhookEvent }) {
  if (w.signature_ok && w.error)
    return (
      <>
        <StatusBadge label="failed" tone="coral" />
        <div className="cell-error">{w.error}</div>
      </>
    );
  return <StatusBadge label={webhookProblem(w) ?? "processed"} tone={webhookTone(w)} />;
}
