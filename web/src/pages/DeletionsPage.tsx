import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { shortId } from "./kyc/logic";
import { DELETION_TABS, deletionMatches, deletionStage, missingSteps, parseDeletionFilter } from "./ops/logic";
import { when } from "./users/logic";

const LIMIT = 200;

function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** F4.7: DPDP deletion tracker. Read-only: the saga runs in the worker; a stuck request means
 * a module's erase step failed and its event waits in Dead letters. */
export function DeletionsPage() {
  const [params, setParams] = useSearchParams();
  const filter = parseDeletionFilter(params.get("show"));
  const tab = DELETION_TABS.find((t) => t.value === filter)!;

  // One status per API call; "In progress" and "Stuck" both come from the newest requests.
  const apiStatus = filter === "completed" || filter === "rejected" ? filter : undefined;
  const list = useQuery({
    queryKey: ["admin", "deletions", apiStatus ?? "all"],
    queryFn: () => gigssyWebApi.getDeletionRequests(apiStatus, LIMIT),
    refetchInterval: 60_000,
  });
  const all = list.data ?? [];
  const rows = all.filter((r) => deletionMatches(r, filter));
  const stuck = all.filter((r) => r.stuck).length;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Account deletions</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            DPDP: a person can undo for 7 days; then the worker erases them module by module. Payments, ratings and
            the audit log are kept without their name.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {DELETION_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            className={t.value === filter ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={t.value === filter}
            onClick={() => setParams(t.value === "open" ? {} : { show: t.value })}
          >
            {t.label}
            {t.value === "stuck" && stuck > 0 ? ` (${stuck})` : ""}
          </button>
        ))}
      </div>

      {stuck > 0 && (
        <p role="alert" style={{ margin: 0 }}>
          {stuck} stuck: a module's erase step failed. Fix the cause, then replay its event in{" "}
          <Link to="/admin/dead-letters">Dead letters</Link>. Each step is safe to run twice.
        </p>
      )}

      <div className="card" style={{ overflowX: "auto" }}>
        {list.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p style={{ margin: 0 }}>Loading deletion requests…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{tab.empty}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Asked</th>
                <th>Account</th>
                <th>Stage</th>
                <th>Erase after</th>
                <th>Modules not done</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const stage = deletionStage(r);
                const missing = missingSteps(r.steps);
                return (
                  <tr key={r.request_id}>
                    <td>{when(r.requested_at)}</td>
                    <td>
                      <Link to={`/admin/users/${r.user_id}`} className="mono" title={r.user_id}>
                        …{shortId(r.user_id)}
                      </Link>
                    </td>
                    <td>
                      <StatusBadge label={stage.label} tone={stage.tone} />
                    </td>
                    <td>{when(r.erase_after)}</td>
                    <td>
                      {r.status === "in_progress" ? (missing.length ? missing.join(", ") : "none") : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {all.length === LIMIT && <p style={{ color: "var(--color-ink-muted)" }}>Showing the newest {LIMIT}.</p>}
      </div>
    </div>
  );
}
