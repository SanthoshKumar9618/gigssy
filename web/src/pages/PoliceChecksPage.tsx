import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError, gigssyWebApi, storageUrl } from "../api/client";
import type { PoliceCheckDetail } from "../api/types";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";
import { secondsLeft, shortId } from "./kyc/logic";
import { clearProblem, formatWait, istToday, minutesSince, waitTone } from "./police/logic";
import { noteValid } from "./safety/logic";
import { label, when } from "./users/logic";

const KEY = ["admin", "police-queue"] as const;
const LIMIT = 100;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409 && /their own/.test(err.message))
      return "This is your own police check: another reviewer has to decide it.";
    if (err.status === 409) return `${err.message}. Another reviewer may have decided it; the queue was refreshed.`;
    if (err.status === 403) return "Your account lacks the reviewer role for this action.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** F4.6: police certificates waiting for a decision. Opening one is audited, like KYC. */
export function PoliceChecksPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<{ detail: PoliceCheckDetail; openedAt: number } | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const queue = useQuery({
    queryKey: KEY,
    queryFn: () => gigssyWebApi.getPoliceQueue(LIMIT),
    refetchInterval: 60_000,
  });

  // Opening writes a pii.view audit row, so it is a click (a mutation), never a query that
  // could run again on window focus.
  const openCheck = useMutation({
    mutationFn: (id: string) => gigssyWebApi.openPoliceCheck(id),
    onSuccess: (detail) => {
      setNotice(null);
      setOpen({ detail, openedAt: Date.now() });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  const rows = queue.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Police checks</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Oldest first. Opening a certificate shows it for 60 seconds and records a{" "}
            <span className="mono">pii.view</span> in the audit log.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void queue.refetch()} disabled={queue.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {open && (
        <ReviewPanel
          key={open.detail.check_id}
          detail={open.detail}
          openedAt={open.openedAt}
          reopening={openCheck.isPending}
          onReopen={() => openCheck.mutate(open.detail.check_id)}
          onClose={() => setOpen(null)}
          onDone={(text) => {
            setOpen(null);
            setNotice({ tone: "teal", text });
            void queryClient.invalidateQueries({ queryKey: KEY });
          }}
          onError={(err) => {
            setNotice({ tone: "coral", text: describeError(err) });
            if (err instanceof ApiError && err.status === 409) {
              setOpen(null);
              void queryClient.invalidateQueries({ queryKey: KEY });
            }
          }}
        />
      )}

      <div className="card" style={{ overflowX: "auto" }}>
        {queue.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(queue.error)}</p>
        ) : queue.isLoading ? (
          <p style={{ margin: 0 }}>Loading police checks…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>Queue clear: nothing to review.</p>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Waiting</th>
                  <th>User</th>
                  <th>Sent</th>
                  <th>Certificate</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const waited = minutesSince(c.requested_at);
                  return (
                    <tr key={c.check_id}>
                      <td>
                        <StatusBadge label={formatWait(waited)} tone={waitTone(waited)} />
                      </td>
                      <td>
                        <Link to={`/admin/users/${c.user_id}`} className="mono" title={c.user_id}>
                          …{shortId(c.user_id)}
                        </Link>
                      </td>
                      <td>{when(c.requested_at)}</td>
                      <td>{c.has_certificate ? "Attached" : "None sent"}</td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={openCheck.isPending}
                          onClick={() => openCheck.mutate(c.check_id)}
                        >
                          {openCheck.isPending && openCheck.variables === c.check_id ? "Opening…" : "Review"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === LIMIT && (
              <p style={{ color: "var(--color-ink-muted)" }}>Showing the oldest {LIMIT}.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ReviewPanel({
  detail,
  openedAt,
  reopening,
  onReopen,
  onClose,
  onDone,
  onError,
}: {
  detail: PoliceCheckDetail;
  openedAt: number;
  reopening: boolean;
  onReopen: () => void;
  onClose: () => void;
  onDone: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [validUntil, setValidUntil] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const ttl = detail.urls_expire_in_seconds ?? 60;
  const remaining = Math.min(ttl, secondsLeft(openedAt + ttl * 1000, now));

  // The name to compare with the certificate.
  const user = useQuery({
    queryKey: ["admin", "user", detail.user_id],
    queryFn: () => gigssyWebApi.getUserDetail(detail.user_id),
  });

  const decide = useMutation({
    mutationFn: (clear: boolean) =>
      gigssyWebApi.decidePoliceCheck(detail.check_id, {
        clear,
        valid_until: clear ? validUntil : undefined,
        note: note.trim() || undefined,
      }),
    onSuccess: (res) =>
      onDone(
        res.status === "cleared"
          ? `Cleared until ${res.valid_until}. The person is told, and flagged gigs open to them once the worker has run.`
          : "Rejected. The person is told and can send another certificate."
      ),
    onError,
  });

  const url = detail.certificate_url;
  const problem = clearProblem(validUntil, !!url, istToday());

  return (
    <section
      className="card"
      aria-label="Review police check"
      style={{ display: "grid", gap: "1rem", borderColor: "var(--color-teal)" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
            {user.data?.display_name ?? (user.isError ? "Couldn't load the name" : "Loading the name…")}
          </h2>
          <div style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>
            {user.data ? `KYC ${label(user.data.kyc_status)} · ` : ""}
            <Link to={`/admin/users/${detail.user_id}`}>Open the user</Link>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          {url && (
            <StatusBadge
              label={remaining > 0 ? `link expires in ${remaining}s` : "link expired"}
              tone={remaining > 15 ? "teal" : remaining > 0 ? "amber" : "coral"}
            />
          )}
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {!url ? (
        <p style={{ margin: 0 }}>No certificate was sent with this request.</p>
      ) : remaining > 0 ? (
        <Certificate key={url} url={storageUrl(url)} />
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          <span>The link expired (60 s), as designed. What you typed below is kept.</span>
          <button type="button" className="btn btn-outline" onClick={onReopen} disabled={reopening}>
            Open again (logs another pii.view)
          </button>
        </div>
      )}

      <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
        Check the full name against the profile, the date, and the police seal.
      </p>

      <label style={{ display: "grid", gap: "0.3rem" }}>
        Note for the audit log (required to reject; the person doesn't see it)
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          rows={2}
          style={{ padding: "0.5rem", font: "inherit" }}
        />
      </label>

      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ display: "grid", gap: "0.3rem" }}>
          Valid until
          <input
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            disabled={!url}
            style={{ padding: "0.5rem" }}
          />
        </label>
        <button
          type="button"
          className="btn btn-teal"
          disabled={!!problem || decide.isPending}
          onClick={() => decide.mutate(true)}
        >
          Clear
        </button>
        <button
          type="button"
          className="btn btn-coral"
          disabled={!noteValid(note) || decide.isPending}
          onClick={() => decide.mutate(false)}
        >
          Reject
        </button>
      </div>
      {problem && <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{problem}</p>}
    </section>
  );
}

/** Usually a photo from the app. The API also takes PDFs, which an <img> can't show. */
function Certificate({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div style={{ display: "grid", gap: "0.5rem", justifyItems: "start" }}>
      {failed ? (
        <span>This can't be shown here. If it is a PDF, open it in a new tab.</span>
      ) : (
        <img
          src={url}
          alt="Police certificate"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          style={{
            maxWidth: "100%",
            maxHeight: 640,
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-sm)",
          }}
        />
      )}
      <a href={url} target="_blank" rel="noopener noreferrer">
        Open full size in a new tab
      </a>
    </div>
  );
}
