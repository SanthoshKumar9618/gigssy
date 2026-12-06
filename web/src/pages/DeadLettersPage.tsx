import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ApiError, gigssyWebApi } from "../api/client";
import type { DeadLetter } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";
import { deadLetterEvent } from "./payments/logic";
import { when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can replay events.";
    if (err.status === 404) return "That dead letter no longer exists. The list has been refreshed.";
    if (err.status === 409) return `It failed again, so it stays parked: ${err.message}`;
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/**
 * F3.6: outbox events a handler gave up on (after its retries). Fix the cause first, then
 * replay: handlers are idempotent, so a replay can't double-apply. The payload stays on the
 * server (it can hold personal data).
 */
export function DeadLettersPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const onlyOpen = params.get("all") !== "1";
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const list = useQuery({
    queryKey: ["admin", "dead-letters", onlyOpen],
    queryFn: () => gigssyWebApi.listDeadLetters(onlyOpen),
  });

  const replay = useMutation({
    mutationFn: (id: number) => gigssyWebApi.replayDeadLetter(id),
    onSuccess: (res) =>
      setNotice({
        tone: "teal",
        text: res.status === "already_replayed" ? `#${res.id} was already replayed.` : `#${res.id} replayed.`,
      }),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "dead-letters"] }),
  });

  function confirmReplay(d: DeadLetter) {
    if (window.confirm(`Replay ${deadLetterEvent(d.handler)} (#${d.id})?\n\nOnly do this after fixing the cause.`))
      replay.mutate(d.id);
  }

  const rows = list.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Dead letters</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Background events that failed after all retries. Fix the cause, then replay.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem" }} role="group" aria-label="Filter dead letters">
        {[
          { v: true, l: "Open" },
          { v: false, l: "All (incl. replayed)" },
        ].map((f) => (
          <button
            key={f.l}
            type="button"
            className={onlyOpen === f.v ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={onlyOpen === f.v}
            onClick={() => setParams(f.v ? {} : { all: "1" })}
          >
            {f.l}
          </button>
        ))}
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="card" style={{ overflowX: "auto" }}>
        {list.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p style={{ margin: 0 }}>Loading dead letters…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            {onlyOpen ? "Nothing is parked. Every event was handled." : "No dead letters yet."}
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Failed</th>
                <th>Event</th>
                <th>Error</th>
                <th>Tries</th>
                <th>State</th>
                {isAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td>{when(d.failed_at)}</td>
                  <td className="mono" title={`event ${d.event_id}`}>
                    {deadLetterEvent(d.handler)}
                  </td>
                  <td style={{ maxWidth: "28rem", wordBreak: "break-word" }}>{d.error}</td>
                  <td>{d.attempts}</td>
                  <td>
                    {d.replayed_at ? (
                      <StatusBadge label={`replayed ${when(d.replayed_at)}`} tone="ink" />
                    ) : (
                      <StatusBadge label="open" tone="coral" />
                    )}
                  </td>
                  {isAdmin && (
                    <td>
                      {!d.replayed_at && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={replay.isPending}
                          onClick={() => confirmReplay(d)}
                        >
                          Replay
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
