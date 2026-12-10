import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import type { NoShowItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";
import { shortId } from "./kyc/logic";
import { NO_SHOW_TABS, parseNoShowStatus, strikeLabel, voidedMessage } from "./ops/logic";
import { noteValid } from "./safety/logic";
import { when } from "./users/logic";

const KEY = ["admin", "no-shows"] as const;
const LIMIT = 100;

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

  const list = useQuery({
    queryKey: [...KEY, status, userId ?? "all"],
    queryFn: () => gigssyWebApi.getNoShows({ status, userId, limit: LIMIT }),
    refetchInterval: 60_000,
  });
  const rows = list.data ?? [];

  function show(next: string, user?: string) {
    setOpen(null);
    setParams({ ...(next !== "counted" ? { status: next } : {}), ...(user ? { user } : {}) });
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>No-shows</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Two counted no-shows in 30 days pause applying for 7 days; three go to the reports queue (BR-15). If a
            worker disputes one and you agree, void it: it stops counting and a ban it caused ends.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        {NO_SHOW_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            className={t.value === status ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={t.value === status}
            onClick={() => show(t.value, userId)}
          >
            {t.label}
          </button>
        ))}
        {userId && (
          <span>
            Only about{" "}
            <Link to={`/admin/users/${encodeURIComponent(userId)}`} className="mono">
              {userId.slice(0, 8)}…
            </Link>{" "}
            <button type="button" className="btn btn-outline" onClick={() => show(status)}>
              Show everyone
            </button>
          </span>
        )}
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

      <div className="card" style={{ overflowX: "auto" }}>
        {list.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p style={{ margin: 0 }}>Loading no-shows…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{tab.empty}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Marked</th>
                <th>Worker</th>
                <th>Gig</th>
                <th>Counted no-shows</th>
                {status === "voided" ? <th>Voided</th> : <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.strike_id}>
                  <td>{when(r.created_at)}</td>
                  <td>
                    <Link to={`/admin/users/${r.user_id}`} className="mono" title={r.user_id}>
                      …{shortId(r.user_id)}
                    </Link>
                  </td>
                  <td>
                    <Link to={`/admin/jobs/${r.job_id}`}>Open the gig</Link>
                  </td>
                  <td>
                    <StatusBadge label={strikeLabel(r)} tone={r.ban_until ? "coral" : r.strikes_30d > 1 ? "amber" : "ink"} />
                  </td>
                  {status === "voided" ? (
                    <td>
                      {when(r.voided_at)}
                      <div style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{r.void_note}</div>
                    </td>
                  ) : (
                    <td style={{ textAlign: "right" }}>
                      {isAdmin && (
                        <button type="button" className="btn btn-outline" onClick={() => setOpen(r)}>
                          Void…
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length === LIMIT && <p style={{ color: "var(--color-ink-muted)" }}>Showing the newest {LIMIT}.</p>}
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
        Do it only after checking (the chat, a call with the client). The gig still shows "no-show"; only the
        penalty is withdrawn.
      </p>
      <label style={{ display: "grid", gap: "0.3rem" }}>
        Why? (audit log; the worker doesn't see it)
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} style={{ padding: "0.5rem" }} />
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
