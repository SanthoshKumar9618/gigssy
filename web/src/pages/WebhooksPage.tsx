import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ApiError, gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { webhookProblem, webhookTone } from "./payments/logic";
import { when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can see the webhook log.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** F3.5: what the payment gateway told us. Problems first: a bad signature is never acted on. */
export function WebhooksPage() {
  const [params, setParams] = useSearchParams();
  const onlyProblems = params.get("all") !== "1";

  const hooks = useQuery({
    queryKey: ["admin", "webhooks", onlyProblems],
    queryFn: () => gigssyWebApi.listWebhooks(onlyProblems),
  });
  const rows = hooks.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Webhook log</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Events from the payment gateway. Each event id is stored once, so a replay is ignored.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void hooks.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem" }} role="group" aria-label="Filter webhooks">
        {[
          { v: true, l: "Problems only" },
          { v: false, l: "All events" },
        ].map((f) => (
          <button
            key={f.l}
            type="button"
            className={onlyProblems === f.v ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={onlyProblems === f.v}
            onClick={() => setParams(f.v ? {} : { all: "1" })}
          >
            {f.l}
          </button>
        ))}
      </div>

      <div className="card" style={{ overflowX: "auto" }}>
        {hooks.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(hooks.error)}
          </p>
        ) : hooks.isLoading ? (
          <p style={{ margin: 0 }}>Loading webhooks…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            {onlyProblems ? "No webhook problems." : "No webhooks received yet."}
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Received</th>
                <th>Gateway</th>
                <th>Event</th>
                <th>Event id</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td>{when(w.received_at)}</td>
                  <td>{w.gateway}</td>
                  <td className="mono">{w.event_type}</td>
                  <td className="mono">{w.event_id}</td>
                  <td>
                    <StatusBadge label={webhookProblem(w) ?? "Handled"} tone={webhookTone(w)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
