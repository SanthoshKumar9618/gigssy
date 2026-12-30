import { useQuery } from "@tanstack/react-query";
import { HeartPulse, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { Tiles } from "../components/Tiles";
import { serviceRows } from "./insights/logic";
import { formatSeconds } from "./ops/logic";
import { toTheSecond, when } from "./users/logic";

/** Redesign 6.10: is Gigssy itself running, and which outside services are set up. */
export function SystemHealthPage() {
  const q = useQuery({ queryKey: ["admin", "health"], queryFn: () => gigssyWebApi.getHealth(), refetchInterval: 60_000, retry: false });
  const h = q.data;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={HeartPulse} title="System health">
          The parts of Gigssy, measured every minute while this page is open, and the outside services it needs.
        </PageTitle>
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          {h && <span className="muted-line">Last check {toTheSecond(h.checked_at)}</span>}
          <button type="button" className="btn btn-outline" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw size={16} /> Check now
          </button>
        </div>
      </div>

      {q.isError && (
        <p role="alert" className="card" style={{ margin: 0 }}>
          {q.error instanceof ApiError
            ? `The API answered with an error (${q.error.code}). The database may be down.`
            : "The Gigssy API doesn't answer. It may be down, or this computer is offline."}
          {h && " The numbers below are from the last check that worked."}
        </p>
      )}
      {!h ? (
        !q.isError && (
          <p className="card" style={{ margin: 0 }}>
            Checking…
          </p>
        )
      ) : (
        <>
          <Tiles
            tiles={[
              { label: "Database answer", value: `${h.health.database_ms} ms`, hint: "one round trip, just now" },
              {
                label: "Events waiting",
                value: String(h.health.outbox_waiting),
                hint: h.health.outbox_waiting ? `oldest ${formatSeconds(h.health.outbox_oldest_seconds).replace(" ago", "")}` : "nothing waiting",
              },
              { label: "Failed events", value: String(h.health.dead_letters), hint: "target 0" },
              { label: "Workers running", value: String(h.health.workers_running), hint: "at least 1" },
            ]}
          />
          <div className="panel table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {serviceRows(h, when).map((s) => (
                  <tr key={s.name}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="split-row-sub">{s.what}</div>
                    </td>
                    <td>
                      <StatusBadge label={s.status} tone={s.tone} />
                    </td>
                    <td className="mono">{s.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted-line">
            “Set up” means an account is connected; we don&apos;t call outside services from here. Failed events are on{" "}
            <Link to="/admin/dead-letters">Dead letters</Link>.
          </p>
        </>
      )}
    </div>
  );
}
