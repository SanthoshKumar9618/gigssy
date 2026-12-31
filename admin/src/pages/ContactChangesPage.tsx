import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ContactRound, RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { ContactChange } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { ContactChangeRow, contactError } from "./users/ContactChange";

const TABS = [
  { value: "requested", label: "Waiting", empty: "Nothing waits for a second admin." },
  { value: "applied", label: "Done", empty: "No changes in the last 180 days." },
  { value: "rejected", label: "Rejected", empty: "None rejected in the last 180 days." },
] as const satisfies ReadonlyArray<{ value: ContactChange["status"]; label: string; empty: string }>;

/** A4: new emails and removed numbers that wait for a second admin, and what people changed themselves. */
export function ContactChangesPage() {
  const { state } = useAuth();
  const me = state.status === "authenticated" ? state.me : null;
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.value === params.get("status")) ?? TABS[0];
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "contact-changes"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
  };
  const { query, rows, count } = usePagedList({
    queryKey: ["admin", "contact-changes", "list", tab.value],
    pageSize: 100,
    load: (limit, offset) => gigssyWebApi.listContactChanges({ status: tab.value, limit, offset }),
    rowsOf: (page) => page,
    rowId: (r) => r.change_id,
  });

  if (me && !me.roles.includes("admin")) return <p role="alert">Only admins can see phone and email changes.</p>;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ContactRound} title="Phone and email changes">
          For people who lost both, or whose number belongs to someone else now. One admin asks on the person&apos;s page, a different one decides
          here.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={refresh} disabled={query.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <div className="panel">
        <ListTabs
          tabs={TABS}
          value={tab.value}
          count={count}
          onChange={(next) => setParams(next === "requested" ? {} : { status: next })}
          onShowEveryone={() => undefined}
        />
        {query.isError ? (
          <p role="alert" className="panel-line">{contactError(query.error)}</p>
        ) : query.isLoading ? (
          <p className="panel-line">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{tab.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.change_id}>
                    <td style={{ verticalAlign: "top" }}>
                      <Link to={`/admin/users/${c.user_id}`}>{c.user_name}</Link>
                    </td>
                    <td>
                      <div style={{ display: "grid", gap: "0.35rem" }}>
                        <ContactChangeRow
                          change={c}
                          myId={me?.user_id ?? null}
                          onDone={(n) => {
                            setNotice(n);
                            refresh();
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={query}>{`Showing the newest ${rows.length}`}</LoadMore>
      </div>
    </div>
  );
}
