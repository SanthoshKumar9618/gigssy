import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Inbox, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { DeadLetter } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { DEAD_LETTER_TABS, deadLetterEvent, parseDeadLetterTab } from "./payments/logic";
import { when } from "./users/logic";

const PAGE = 200;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can retry events.";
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
  const tab = parseDeadLetterTab(params.get("show"));
  const onlyOpen = tab === "open";
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const { query: list, rows: all } = usePagedList({
    queryKey: ["admin", "dead-letters", onlyOpen],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.listDeadLetters(onlyOpen, limit, offset),
    rowsOf: (page) => page,
    rowId: (d) => d.id,
  });

  const replay = useMutation({
    mutationFn: (id: number) => gigssyWebApi.replayDeadLetter(id),
    onSuccess: (res) =>
      setNotice({
        tone: "teal",
        text: res.status === "already_replayed" ? `#${res.id} was already retried.` : `#${res.id} worked this time.`,
      }),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "dead-letters"] }),
  });

  function confirmReplay(d: DeadLetter) {
    if (window.confirm(`Retry ${deadLetterEvent(d.handler)} (#${d.id})?\n\nOnly do this after fixing the cause.`))
      replay.mutate(d.id);
  }

  const rows = tab === "retried" ? all.filter((d) => d.replayed_at) : all;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Inbox} title="Dead letters">
          Background events that failed after every try. Target: 0. Fix the cause, then retry.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={DEAD_LETTER_TABS}
          value={tab}
          count={list.data && `${rows.length}${list.hasNextPage ? "+" : ""}`}
          onChange={(next) => setParams(next === "open" ? {} : { show: next })}
          onShowEveryone={() => undefined}
        />
        {list.isError ? (
          <p role="alert" className="panel-line">
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p className="panel-line">Loading dead letters…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{DEAD_LETTER_TABS.find((t) => t.value === tab)!.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Failed</th>
                  <th>Event</th>
                  <th>Error</th>
                  <th className="num">Tries</th>
                  {(isAdmin || tab !== "open") && <th className="num" aria-label="Retry" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{when(d.failed_at)}</td>
                    <td className="mono" title={`event ${d.event_id}`}>
                      {deadLetterEvent(d.handler)}
                    </td>
                    <td style={{ minWidth: "14rem", maxWidth: "28rem", overflowWrap: "anywhere" }}>{d.error}</td>
                    <td className="num mono">{d.attempts}</td>
                    {(isAdmin || tab !== "open") && (
                      <td className="num">
                        {d.replayed_at ? (
                          <StatusBadge label={`retried ${when(d.replayed_at)}`} tone="teal" />
                        ) : isAdmin ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={replay.isPending}
                            onClick={() => confirmReplay(d)}
                          >
                            Retry
                          </button>
                        ) : (
                          <StatusBadge label="open" tone="coral" />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={list}>{`From the newest ${all.length}`}</LoadMore>
      </div>
      <p className="muted-line">
        {isAdmin
          ? "A retry runs the event again at once. If it fails again it stays here. Steps that already worked are not repeated."
          : "You can read this list. Only admins can retry an event."}
      </p>
    </div>
  );
}
