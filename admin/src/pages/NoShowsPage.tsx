import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, UserX } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { NoShowItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { shortId } from "./kyc/logic";
import { NO_SHOW_TABS, banLabel, noShowMatches, parseNoShowStatus, voidedMessage } from "./ops/logic";
import { noteValid } from "./safety/logic";
import { when } from "./users/logic";

const KEY = ["admin", "no-shows"] as const;
const PAGE = 100;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. The list was refreshed.`;
    if (err.status === 403) return "Only admins can void a no-show.";
    if (err.status === 404) return "That no-show no longer exists. The list was refreshed.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** F4.7: no-show disputes. A worker who says the client was wrong contacts support; an admin
 * checks (chat, the client) and voids the strike here. The job keeps its "no-show" record. */
export function NoShowsPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [open, setOpen] = useState<NoShowItem | null>(null);
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");

  const [params, setParams] = useSearchParams();
  const status = parseNoShowStatus(params.get("status"));
  const userId = params.get("user") ?? undefined;
  const tab = NO_SHOW_TABS.find((t) => t.value === status)!;

  const { query: list, rows, count } = usePagedList({
    queryKey: [...KEY, status, userId ?? "all"],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getNoShows({ status, userId, limit, offset }),
    rowsOf: (page) => page,
    rowId: (r) => r.strike_id,
    refetchInterval: 60_000,
  });
  const [search, setSearch] = useState("");
  const shown = rows.filter((r) => noShowMatches(r, search));

  function show(next: string, user?: string) {
    setOpen(null);
    setParams({ ...(next !== "counted" ? { status: next } : {}), ...(user ? { user } : {}) });
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={UserX} title="No-shows">
          Workers: marked by clients. Two counted no-shows in 30 days pause applying for 7 days; three go to the reports queue
          (BR-15). Clients: counted by an admin when deciding a worker&apos;s case; the third in 30 days goes to the reports queue. If one is
          wrong, void it: it stops counting and a ban it caused ends.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {!isAdmin && (
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read no-shows. Only admins can void one.</p>
      )}

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {open && (
        <VoidForm
          key={open.strike_id}
          item={open}
          onCancel={() => setOpen(null)}
          onDone={(text) => {
            setNotice({ tone: "teal", text });
            setOpen(null);
            void queryClient.invalidateQueries({ queryKey: KEY });
          }}
          onError={(err) => {
            setNotice({ tone: "coral", text: describeError(err) });
            if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
              setOpen(null);
              void queryClient.invalidateQueries({ queryKey: KEY });
            }
          }}
        />
      )}

      <div className="panel">
        <ListTabs
          tabs={NO_SHOW_TABS}
          value={status}
          count={count}
          onChange={(next) => show(next, userId)}
          userId={userId}
          onShowEveryone={() => show(status)}
        />
        {rows.length > 0 && (
          <div className="panel-bar">
            <input
              type="search"
              aria-label="Person or gig"
              placeholder="Person or gig"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <span>
              {shown.length} {shown.length === 1 ? "no-show" : "no-shows"}
            </span>
          </div>
        )}
        {list.isError ? (
          <p role="alert" className="panel-line">
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p className="panel-line">Loading no-shows…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{tab.empty}</p>
        ) : shown.length === 0 ? (
          <p className="panel-line">Nothing here matches “{search.trim()}”.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Marked</th>
                  <th>Who didn&apos;t come</th>
                  <th>Gig</th>
                  <th className="num">Counted in 30 days</th>
                  <th>Apply ban</th>
                  {status === "voided" ? <th>Voided</th> : isAdmin && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.strike_id}>
                    <td className="mono">{when(r.created_at)}</td>
                    <td>
                      <Link to={`/admin/users/${r.user_id}`} title={r.user_id}>
                        {r.user_name ?? `…${shortId(r.user_id)}`}
                      </Link>
                      <div className="split-row-sub">{r.kind === "client_no_show" ? "the client" : "a worker"}</div>
                    </td>
                    <td>
                      <Link to={`/admin/jobs/${r.job_id}`}>{r.job_title ?? "Open the gig"}</Link>
                      {r.client_name && <div className="split-row-sub">{r.client_name}</div>}
                    </td>
                    <td className="num mono" style={r.strikes_30d > 1 ? { color: "var(--color-coral-ink)", fontWeight: 600 } : undefined}>
                      {r.strikes_30d}
                    </td>
                    <td>{r.ban_until ? <StatusBadge label={banLabel(r.ban_until)} tone="coral" /> : "—"}</td>
                    {status === "voided" ? (
                      <td>
                        {when(r.voided_at)}
                        <div style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{r.void_note}</div>
                      </td>
                    ) : (
                      isAdmin && (
                        <td className="num">
                          <button type="button" className="btn btn-outline" onClick={() => setOpen(r)}>
                            Void…
                          </button>
                        </td>
                      )
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={list}>{`Showing and searching the newest ${rows.length}`}</LoadMore>
      </div>
    </div>
  );
}

function VoidForm({
  item,
  onCancel,
  onDone,
  onError,
}: {
  item: NoShowItem;
  onCancel: () => void;
  onDone: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [note, setNote] = useState("");
  const act = useMutation({
    mutationFn: () => gigssyWebApi.voidNoShow(item.strike_id, note.trim()),
    onSuccess: (res) => onDone(voidedMessage(res)),
    onError,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (noteValid(note)) act.mutate();
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Void no-show"
      className="card"
      style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}
    >
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Void the no-show of {when(item.created_at)}</h2>
      <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
        Do it only after checking (the chat, a call with the other person). The record stays; it only stops counting.
      </p>
      <label className="field-label">
        Why? (audit log; they don't see it)
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </label>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={!noteValid(note) || act.isPending}>
          {act.isPending ? "Saving…" : "Void no-show"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
