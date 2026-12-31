import { Fragment, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { Signal } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { Tiles } from "../components/Tiles";
import { SEVERITY_TONE, signalLink, signalText } from "./insights/logic";
import { noteValid } from "./safety/logic";
import { accountTone, label, when } from "./users/logic";

const KEY = ["admin", "signals"] as const;
const PAGE = 100;
const keyOf = (s: Signal) => `${s.kind}/${s.user_id}`;

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 403 ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** Redesign 6.10: patterns a person should look at. Nobody is blocked by a signal. */
export function SignalsPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { query: signals, rows, first } = usePagedList({
    queryKey: KEY,
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getSignals(limit, offset),
    rowsOf: (page) => page.items,
    rowId: keyOf,
    refetchInterval: 60_000,
  });
  const numbers = first?.numbers;

  const dismiss = useMutation({
    mutationFn: ({ s, note }: { s: Signal; note: string }) => gigssyWebApi.dismissSignal(s.kind, s.user_id, note),
    onSuccess: (_, { s }) => {
      setOpen(null);
      setNotice({ tone: "teal", text: `Dismissed for ${s.display_name}. It comes back if something new happens.` });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ShieldAlert} title="Fraud signals">
          Patterns worth a look, from the last 30 days. A signal blocks nobody; a person decides.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void signals.refetch()} disabled={signals.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {!isAdmin && <p className="muted-line">You can read signals. Only admins can dismiss one.</p>}
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      {numbers && (
        <Tiles
          tiles={[
            { label: "Open signals", value: String(numbers.open_signals) },
            { label: "Pay-outside reports", value: String(numbers.fee_bypass_reports_7d), hint: "last 7 days" },
            { label: "Accounts hidden by rule", value: String(numbers.hidden_by_rule), hint: "3 reports in 24 h" },
          ]}
        />
      )}
      <div className="panel">
        {signals.isError ? (
          <p role="alert" className="panel-line">
            {describeError(signals.error)}
          </p>
        ) : signals.isLoading ? (
          <p className="panel-line">Looking for patterns…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">No open signals.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Signal</th>
                  <th>Who</th>
                  <th>Last time</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const text = signalText(s);
                  const link = signalLink(s);
                  const id = keyOf(s);
                  return (
                    <Fragment key={id}>
                      <tr>
                        <td>
                          <StatusBadge label={s.severity} tone={SEVERITY_TONE[s.severity]} />
                        </td>
                        <td style={{ minWidth: 200 }}>
                          <strong>{text.title}</strong>
                          <div className="split-row-sub">{text.detail}</div>
                        </td>
                        <td>
                          <Link to={`/admin/users/${s.user_id}`} style={{ fontWeight: 600 }}>
                            {s.display_name}
                          </Link>{" "}
                          {s.account_status !== "active" && <StatusBadge label={label(s.account_status)} tone={accountTone(s.account_status)} />}
                        </td>
                        <td>{when(s.last_at)}</td>
                        <td className="num">
                          <Link to={link.to} className="btn btn-outline" aria-label={`Review ${s.display_name}: ${link.label}`}>
                            Review
                          </Link>{" "}
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn btn-outline"
                              aria-expanded={open === id}
                              aria-label={`Dismiss the signal about ${s.display_name}`}
                              onClick={() => setOpen(open === id ? null : id)}
                            >
                              Dismiss…
                            </button>
                          )}
                        </td>
                      </tr>
                      {open === id && (
                        <tr>
                          <td colSpan={5}>
                            <DismissForm busy={dismiss.isPending} onDismiss={(note) => dismiss.mutate({ s, note })} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={signals}>{`Showing ${rows.length} of ${numbers?.open_signals ?? rows.length}, most serious first`}</LoadMore>
      </div>
    </div>
  );
}

function DismissForm({ busy, onDismiss }: { busy: boolean; onDismiss: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <form
      style={{ display: "grid", gap: "0.75rem", maxWidth: 520 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (noteValid(note) && !busy) onDismiss(note.trim());
      }}
    >
      <label className="field-label">
        Why is this harmless? For the audit log
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} disabled={busy} />
      </label>
      <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={!noteValid(note) || busy}>
        {busy ? "Saving…" : "Dismiss this signal"}
      </button>
    </form>
  );
}
