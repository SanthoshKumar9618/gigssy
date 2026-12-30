import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { downloadCsv } from "../components/download";
import { ListTabs } from "../components/ListTabs";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { actorName, AUDIT_GROUPS, AUDIT_TABS, auditCsv, auditDetails, auditQuery, auditTarget, parseKind } from "./staff/logic";
import { toTheSecond } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 403 ? "Only admins can read the audit log." : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** Redesign 6.3: who did what. Filters live in the address, so a link can be shared. */
export function AuditLogPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const kind = parseKind(params.get("kind"));
  const query = auditQuery(params);

  const log = useInfiniteQuery({
    queryKey: ["admin", "audit", query],
    queryFn: ({ pageParam }) => gigssyWebApi.listAudit(query, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before ?? undefined,
    enabled: isAdmin,
  });
  const staff = useQuery({ queryKey: ["admin", "staff"], queryFn: () => gigssyWebApi.listStaff(), enabled: isAdmin });

  const save = useMutation({
    mutationFn: () => gigssyWebApi.exportAudit(query),
    onSuccess: (res) => {
      downloadCsv(`gigssy-audit-${new Date().toISOString().slice(0, 10)}.csv`, auditCsv(res.items));
      setNotice({
        tone: res.more ? "coral" : "teal",
        text: res.more
          ? `The file has only the newest ${res.items.length} entries. Choose fewer days to get the rest.`
          : `Saved ${res.items.length} ${res.items.length === 1 ? "entry" : "entries"}. The export is in the log too.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["admin", "audit"] });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  const title = (
    <PageTitle icon={FileText} title="Audit log">
      Every staff action and every time staff opened ID documents. Read-only: nobody can change or delete an entry.
    </PageTitle>
  );
  if (!isAdmin) {
    return (
      <div style={{ display: "grid", gap: "1.25rem" }}>
        {title}
        <p role="alert" style={{ margin: 0 }}>
          Only admins can read the audit log.
        </p>
      </div>
    );
  }

  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];
  const backwards = !!query.first_day && !!query.last_day && query.first_day > query.last_day;
  const filtered = Object.keys(query).some((k) => k !== "kind");

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        {title}
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="btn btn-outline" onClick={() => void log.refetch()} disabled={log.isFetching}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => save.mutate()}
            disabled={save.isPending || rows.length === 0}
          >
            <Download size={16} /> {save.isPending ? "Preparing…" : "Export CSV"}
          </button>
        </div>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={AUDIT_TABS}
          value={kind}
          count={log.data && `${rows.length}${log.hasNextPage ? "+" : ""}`}
          onChange={(next) => set("kind", next === "staff" ? "" : next)}
          userId={query.about_id}
          onShowEveryone={() => set("user", "")}
        />
        <div className="panel-bar audit-filters">
          <label>
            Action
            <select value={query.group ?? ""} onChange={(e) => set("action", e.target.value)}>
              <option value="">All actions</option>
              {AUDIT_GROUPS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Done by
            <select value={query.actor_id ?? ""} onChange={(e) => set("by", e.target.value)}>
              <option value="">Anyone</option>
              {staff.data?.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name}
                </option>
              ))}
              {query.actor_id && !staff.data?.some((m) => m.user_id === query.actor_id) && (
                <option value={query.actor_id}>…{query.actor_id.slice(-6)}</option>
              )}
            </select>
          </label>
          <label>
            From
            <input type="date" value={query.first_day ?? ""} onChange={(e) => set("from", e.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={query.last_day ?? ""} onChange={(e) => set("to", e.target.value)} />
          </label>
          {filtered && (
            <button type="button" className="btn btn-outline" onClick={() => setParams(kind === "staff" ? {} : { kind })}>
              Clear filters
            </button>
          )}
        </div>

        {log.isError && (
          <p role="alert" className="panel-line">
            {describeError(log.error)}
          </p>
        )}
        {log.isLoading ? (
          <p className="panel-line">Loading the log…</p>
        ) : rows.length > 0 ? (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const target = auditTarget(r);
                  return (
                    <tr key={r.id}>
                      <td className="mono" style={{ whiteSpace: "normal", minWidth: "7.5rem" }}>
                        {toTheSecond(r.at)}
                      </td>
                      <td>
                        {r.actor_id ? (
                          <Link to={`/admin/users/${r.actor_id}`} style={{ fontWeight: 600 }}>
                            {actorName(r)}
                          </Link>
                        ) : (
                          <strong>{actorName(r)}</strong>
                        )}
                        <div className="split-row-sub mono">
                          {r.actor_kind === "system" ? "automatic" : r.actor_kind === "user" ? "app user" : (r.ip ?? "staff")}
                        </div>
                      </td>
                      <td className="mono">{r.action}</td>
                      <td>{target.to ? <Link to={target.to}>{target.text}</Link> : target.text}</td>
                      <td style={{ minWidth: "14rem", maxWidth: "28rem", overflowWrap: "anywhere" }}>{auditDetails(r.data) || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : log.data ? (
          <p className="panel-line">
            {backwards ? "“From” is after “To”." : filtered ? "Nothing in the log matches these filters." : "Nothing in the log yet."}
          </p>
        ) : null}
        {log.hasNextPage && (
          <div className="panel-line">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void log.fetchNextPage()}
              disabled={log.isFetchingNextPage}
            >
              {log.isFetchingNextPage ? "Loading…" : "Show older"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
