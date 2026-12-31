import { Eraser, RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { DeletionRequestItem } from "../api/types";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { shortId } from "./kyc/logic";
import { DELETION_TABS, deletionMatches, deletionStage, HELD_FOR, missingSteps, parseDeletionFilter } from "./ops/logic";
import { when } from "./users/logic";

const PAGE = 200;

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

  // One status per API call; "In progress" and "Stuck" both come from the newest requests, "On hold" from the waiting ones.
  const apiStatus = filter === "completed" || filter === "cancelled" ? filter : filter === "held" ? "requested" : undefined;
  const { query: list, rows: all } = usePagedList({
    queryKey: ["admin", "deletions", apiStatus ?? "all"],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getDeletionRequests(apiStatus, limit, offset),
    rowsOf: (page) => page,
    rowId: (r) => r.request_id,
    refetchInterval: 60_000,
  });
  const rows = all.filter((r) => deletionMatches(r, filter));
  const stuck = all.filter((r) => r.stuck).length;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Eraser} title="Account deletions (DPDP)">
          DPDP: a person can undo for 7 days; then the worker erases them module by module. Payments, ratings and
          the audit log are kept without their name. An admin's hold, a serious open report or a case about them makes it wait.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {stuck > 0 && (
        <p role="alert" style={{ margin: 0 }}>
          {stuck} stuck: a module's erase step failed. Fix the cause, then retry its event in{" "}
          <Link to="/admin/dead-letters">Dead letters</Link>. Each step is safe to run twice.
        </p>
      )}

      <div className="panel">
        <ListTabs
          tabs={DELETION_TABS.map((t) => ({
            value: t.value,
            label: t.value === "stuck" && stuck > 0 && filter !== "stuck" ? `${t.label} (${stuck})` : t.label,
          }))}
          value={filter}
          count={list.data && `${rows.length}${list.hasNextPage ? "+" : ""}`}
          onChange={(next) => setParams(next === "open" ? {} : { show: next })}
          onShowEveryone={() => undefined}
        />
        {list.isError ? (
          <p role="alert" className="panel-line">
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p className="panel-line">Loading deletion requests…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{tab.empty}</p>
        ) : (
          <div className="table-scroll">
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
                  return (
                    <tr key={r.request_id}>
                      <td className="mono">{when(r.requested_at)}</td>
                      <td className="mono">
                        <Link to={`/admin/users/${r.user_id}`} title={r.user_id}>
                          …{shortId(r.user_id)}
                        </Link>
                      </td>
                      <td>
                        <StatusBadge label={stage.label} tone={stage.tone} />
                      </td>
                      <td className="mono">{when(r.erase_after)}</td>
                      <td>
                        <ModulesLeft r={r} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={list}>{`From the newest ${all.length} requests`}</LoadMore>
      </div>
    </div>
  );
}

function ModulesLeft({ r }: { r: DeletionRequestItem }) {
  if (r.held_for) {
    return (
      <span className="split-row-sub">
        {HELD_FOR[r.held_for]}
        {r.held_for === "hold" && r.hold_until && `, until ${when(r.hold_until)}`}
      </span>
    );
  }
  if (r.status === "requested") return <span className="split-row-sub">waiting for the 7 days to end</span>;
  if (r.status === "cancelled" || r.status === "rejected") return <span className="split-row-sub">nothing was erased</span>;
  const left = r.status === "in_progress" ? missingSteps(r.steps) : [];
  if (!left.length) return <span className="split-row-sub">none</span>;
  return (
    <span className="badge-list">
      {left.map((name) => (
        <StatusBadge key={name} label={name} tone={r.stuck ? "coral" : "ink"} />
      ))}
    </span>
  );
}
