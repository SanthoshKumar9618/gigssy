import { RefreshCw, Zap } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { Tiles } from "../components/Tiles";
import { BOOST_TABS, parseBoostState, share } from "./insights/logic";
import { label, when } from "./users/logic";

const PAGE = 100;

/** Redesign 6.10: paid boosts and what happened after them. */
export function BoostsPage() {
  const [params, setParams] = useSearchParams();
  const state = parseBoostState(params.get("state"));
  const { query: boosts, rows, first } = usePagedList({
    queryKey: ["admin", "boosts", state],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getBoosts(state, limit, offset),
    rowsOf: (page) => page.items,
    rowId: (b) => b.order_id,
    refetchInterval: 60_000,
  });
  const s = first?.summary;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Zap} title="Boosts">
          Boosts clients paid for and what happened after them. Prices are set on the Prices page.
        </PageTitle>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <Link to="/admin/prices" className="btn btn-outline">
            Edit boost prices
          </Link>
          <button type="button" className="btn btn-outline" onClick={() => void boosts.refetch()} disabled={boosts.isFetching}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </div>

      {s && (
        <Tiles
          tiles={[
            { label: "Running now", value: String(s.running) },
            { label: "Paid this month", value: formatPaise(s.month_paid_paise), hint: `${s.month_count} ${s.month_count === 1 ? "boost" : "boosts"}, GST included` },
            { label: "Hired after a boost", value: share(s.month_hired, s.month_started), hint: `${s.month_hired} of ${s.month_started} this month` },
            { label: "Refunded", value: formatPaise(s.month_refunded_paise), hint: "of this month's boosts" },
          ]}
        />
      )}

      <div className="panel">
        <ListTabs
          tabs={BOOST_TABS}
          value={state}
          count={s && String(s[state])}
          onChange={(next) => setParams(next === "running" ? {} : { state: next })}
          onShowEveryone={() => undefined}
        />
        {boosts.isError ? (
          <p role="alert" className="panel-line">
            {boosts.error instanceof ApiError ? `${boosts.error.code}: ${boosts.error.message}` : "Can't reach the Gigssy API."}
          </p>
        ) : boosts.isLoading ? (
          <p className="panel-line">Loading boosts…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{BOOST_TABS.find((t) => t.value === state)?.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Gig</th>
                  <th>Boost</th>
                  <th>{state === "running" ? "Runs until" : state === "ended" ? "Ended" : "Paid on"}</th>
                  <th>Paid</th>
                  <th>Workers alerted</th>
                  <th>Applied since</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.order_id}>
                    <td>
                      <Link to={`/admin/jobs/${b.job_id}`} style={{ fontWeight: 600 }}>
                        {b.job_title}
                      </Link>
                      <div className="split-row-sub">
                        {label(b.category)} · <Link to={`/admin/users/${b.client_id}`}>{b.client_name}</Link>
                      </div>
                    </td>
                    <td>
                      <StatusBadge label={b.tier === "urgent" ? "Urgent" : "Wider reach"} tone={b.tier === "urgent" ? "coral" : "amber"} />
                    </td>
                    <td>{when(state === "refunded" ? b.paid_at : b.ends_at)}</td>
                    <td className="mono">
                      {formatPaise(b.amount_paise)}
                      {b.refunded_paise > 0 && <div className="split-row-sub">{formatPaise(b.refunded_paise)} back</div>}
                    </td>
                    <td className="mono">{b.starts_at ? b.alerted : "—"}</td>
                    <td className="mono">
                      {b.starts_at ? b.applied : "—"} {b.hired && <StatusBadge label="hired" tone="teal" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={boosts}>{`Showing the newest ${rows.length}`}</LoadMore>
      </div>
      <p className="muted-line">Alerted and applied are counted while the boost runs. They don&apos;t prove the boost caused them.</p>
    </div>
  );
}
