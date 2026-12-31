import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListTodo, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { gigssyWebApi } from "../api/client";
import type { Decision } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { aboutText, canDecide, decideAt, describeError, QUEUE, waited } from "./messages/logic";
import { when } from "./users/logic";

const KEY = ["admin", "decisions"];
const LIMIT = 200; // the server's
const TABS = [
  { value: "all", label: "All", empty: "Nothing waits for a decision." },
  { value: "free", label: "Nobody has it", empty: "Everything that waits has an owner." },
  { value: "mine", label: "Mine", empty: "You have nothing open." },
] as const;

/** A10: every queue in one list, oldest first, and who is on it. */
export function DecisionsPage() {
  const { state } = useAuth();
  const myId = state.status === "authenticated" ? state.me.user_id : "";
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("all");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const list = useQuery({ queryKey: KEY, queryFn: gigssyWebApi.listDecisions, refetchInterval: 60_000 });
  const own = useMutation({
    mutationFn: ({ d, take }: { d: Decision; take: boolean }) =>
      take ? gigssyWebApi.takeDecision(d.queue, d.item_id) : gigssyWebApi.giveBackDecision(d.queue, d.item_id),
    onSuccess: () => setNotice(null),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const all = list.data ?? [];
  const rows = all.filter((d) => tab === "all" || (tab === "mine" ? d.owner_id === myId : !d.owner_id));

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ListTodo} title="To decide">
          Everything that waits for one of us, the longest wait first. &quot;I&apos;m on it&quot; tells your colleagues; you decide on the
          item&apos;s own page.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <div className="panel">
        <ListTabs
          tabs={TABS}
          value={tab}
          count={list.data && (all.length === LIMIT ? `${rows.length}+` : String(rows.length))}
          onChange={setTab}
          onShowEveryone={() => undefined}
        />
        {list.isError ? (
          <p role="alert" className="panel-line">{describeError(list.error)}</p>
        ) : list.isLoading ? (
          <p className="panel-line">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{TABS.find((t) => t.value === tab)!.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Waiting</th>
                  <th>What</th>
                  <th>About</th>
                  <th>Who has it</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={`${d.queue}-${d.item_id}`}>
                    <td className="mono" title={d.since ? when(d.since) : undefined}>{waited(d.since)}</td>
                    <td>
                      <strong>{QUEUE[d.queue]}</strong>
                      <div className="split-row-sub">{aboutText(d)}</div>
                    </td>
                    <td>
                      {d.person_id ? <Link to={`/admin/users/${d.person_id}`}>{d.person_name ?? "Open the person"}</Link> : "Many people"}
                      {d.asked_by && <div className="split-row-sub">asked by {d.asked_by === myId ? "you" : (d.asked_by_name ?? "staff")}</div>}
                    </td>
                    <td>
                      {d.owner_id ? (
                        <StatusBadge label={d.owner_id === myId ? "you" : (d.owner_name ?? "a colleague")} tone={d.owner_id === myId ? "teal" : "ink"} />
                      ) : (
                        <span style={{ color: "var(--color-ink-muted)" }}>Nobody</span>
                      )}
                    </td>
                    <td className="num">
                      <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", flexWrap: "wrap" }}>
                        {!canDecide(d, myId) ? (
                          <span style={{ color: "var(--color-ink-muted)" }}>Another admin decides</span>
                        ) : (
                          <>
                            {d.queue !== "case" && !d.owner_id && (
                              <button type="button" className="btn btn-outline" disabled={own.isPending} onClick={() => own.mutate({ d, take: true })}>
                                I&apos;m on it
                              </button>
                            )}
                            {d.queue !== "case" && d.owner_id && (
                              <button type="button" className="btn btn-outline" disabled={own.isPending} onClick={() => own.mutate({ d, take: false })}>
                                {d.owner_id === myId ? "Give back" : "Make it free"}
                              </button>
                            )}
                            <Link to={decideAt(d)} className="btn btn-primary">
                              Open
                            </Link>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
