import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, RefreshCw, Shield } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi, storageUrl } from "../api/client";
import type { PoliceCheckDetail, PoliceQueueItem } from "../api/types";
import { DecidedPanel, PersonLink } from "../components/DecidedPanel";
import { HideTimer } from "../components/HideTimer";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { neighbour } from "../components/shortcuts";
import { StatusBadge } from "../components/StatusBadge";
import { secondsLeft, shortId } from "./kyc/logic";
import { DECIDED_POLICE_TABS, clearProblem, formatWait, istToday, minutesSince, waitTone } from "./police/logic";
import { noteValid } from "./safety/logic";
import { day, label, when } from "./users/logic";

const KEY = ["admin", "police-queue"] as const;
const DECIDED_KEY = ["admin", "police-decided"] as const;
const LIMIT = 100;

const checkId = (c: PoliceQueueItem) => c.check_id;

/** Nobody decides their own certificate: it stays in the list for another reviewer. */
function isOwnCheck(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && /their own/.test(err.message);
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (isOwnCheck(err))
      return "This is your own police check: another reviewer has to decide it.";
    if (err.status === 409) return `${err.message}. Another reviewer may have decided it; the queue was refreshed.`;
    if (err.status === 403) return "Your account lacks the reviewer role for this action.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** An opened certificate and the moment it must disappear (0 = hidden by hand). */
interface Opened {
  detail: PoliceCheckDetail;
  hideAt: number;
}

/** F4.6: police certificates, the queue on the left and one check on the right. Opening is audited, like KYC. */
export function PoliceChecksPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<PoliceQueueItem | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null); // always of `selected`
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const queue = useQuery({
    queryKey: KEY,
    queryFn: () => gigssyWebApi.getPoliceQueue(LIMIT),
    refetchInterval: 60_000,
  });
  const rows = queue.data ?? [];

  // A refresh may drop the one being reviewed (someone else decided it). Never swap another person
  // in under the reviewer's hands: keep it, and the server answers 409 if they decide it.
  const current = (selected && rows.find((c) => c.check_id === selected.check_id)) ?? selected ?? rows[0] ?? null;

  // The last check asked for. A slow answer for another one is dropped.
  const wanted = useRef<string | null>(null);

  // Opening writes a pii.view audit row, so it is a click (a mutation), never a query that
  // could run again on window focus.
  const openCheck = useMutation({
    mutationFn: (id: string) => gigssyWebApi.openPoliceCheck(id),
    onSuccess: (detail, id) => {
      if (wanted.current !== id) return;
      setOpened({ detail, hideAt: Date.now() + (detail.urls_expire_in_seconds ?? 60) * 1000 });
    },
    onError: (err, id) => {
      if (wanted.current === id) setNotice({ tone: "coral", text: describeError(err) });
    },
  });

  function select(item: PoliceQueueItem | null) {
    wanted.current = null;
    setSelected(item);
    setOpened(null);
  }

  /** Takes a decided check off the list at once and moves to the one after it. */
  function leave(id: string) {
    select(neighbour(rows, id, checkId));
    queryClient.setQueryData<PoliceQueueItem[]>(KEY, (old) => old?.filter((c) => c.check_id !== id));
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: DECIDED_KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] }); // the count in the menu
  }

  const decide = useMutation({
    mutationFn: (v: { id: string; clear: boolean; validUntil?: string; note?: string }) =>
      gigssyWebApi.decidePoliceCheck(v.id, { clear: v.clear, valid_until: v.validUntil, note: v.note }),
    onSuccess: (res, v) => {
      setNotice({
        tone: "teal",
        text:
          res.status === "cleared"
            ? `Approved until ${res.valid_until}. The person is told, and flagged gigs open to them once the worker has run.`
            : "Rejected. The person is told and can send another certificate.",
      });
      leave(v.id);
    },
    onError: (err, v) => {
      setNotice({ tone: "coral", text: describeError(err) });
      if (err instanceof ApiError && err.status === 409 && !isOwnCheck(err)) leave(v.id);
    },
  });

  function open() {
    if (!current) return;
    wanted.current = current.check_id;
    setSelected(current);
    setNotice(null);
    openCheck.mutate(current.check_id);
  }

  const oldest = Math.max(0, ...rows.map((c) => minutesSince(c.requested_at)));

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Shield} title="Police checks">
          Certificates for gigs that need one. Oldest first; target within 2 days. Opening one shows it for 60 seconds
          and records a <span className="mono">pii.view</span> in the audit log.
        </PageTitle>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          {queue.data && <StatusBadge label={`${rows.length === LIMIT ? `${LIMIT}+` : rows.length} waiting`} tone="ink" />}
          {rows.length > 0 && <StatusBadge label={`oldest ${formatWait(oldest)}`} tone={waitTone(oldest)} />}
          <button type="button" className="btn btn-outline" onClick={() => {
              void queue.refetch();
              void queryClient.invalidateQueries({ queryKey: DECIDED_KEY });
            }}
            disabled={queue.isFetching}
          >
            <RefreshCw size={16} /> {queue.isFetching ? "Refreshing" : "Refresh"}
          </button>
        </div>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {queue.isError && (
        <p role="alert" className="card" style={{ margin: 0 }}>
          Couldn't load the queue: {describeError(queue.error)}
        </p>
      )}

      {queue.isLoading ? (
        <p className="card" style={{ margin: 0 }}>
          Loading police checks…
        </p>
      ) : current ? (
        <div className="split">
          <section className="split-list" aria-label="Queue">
            <div className="split-rows">
              {rows.map((c) => {
                const waited = minutesSince(c.requested_at);
                return (
                  <button
                    key={c.check_id}
                    type="button"
                    className="split-row"
                    aria-current={c.check_id === current.check_id ? "true" : undefined}
                    disabled={decide.isPending}
                    onClick={() => c.check_id !== current.check_id && select(c)}
                  >
                    <span className="split-row-top">
                      <strong title={c.user_id}>{c.display_name ?? `…${shortId(c.user_id)}`}</strong>
                      <span className="mono" style={{ color: `var(--color-${waitTone(waited)}-ink)` }}>
                        {formatWait(waited)}
                      </span>
                    </span>
                    <span className="split-row-sub">
                      {c.has_certificate ? "Certificate attached" : "No certificate sent"} · {when(c.requested_at)}
                    </span>
                  </button>
                );
              })}
            </div>
            {rows.length === LIMIT && <p className="split-keys">Showing the oldest {LIMIT}.</p>}
          </section>
          <ReviewPanel
            key={current.check_id}
            item={current}
            opened={opened}
            opening={openCheck.isPending && openCheck.variables === current.check_id}
            deciding={decide.isPending}
            onOpen={open}
            onHide={() => setOpened(opened && { ...opened, hideAt: 0 })}
            onTouch={() => setSelected(current)}
            onDecide={(v) => decide.mutate({ id: current.check_id, ...v })}
          />
        </div>
      ) : queue.data ? (
        <p className="card" style={{ margin: 0, color: "var(--color-ink-muted)" }}>
          Queue clear: nothing to review.
        </p>
      ) : null}

      <DecidedPanel
        title="Decided"
        tabs={DECIDED_POLICE_TABS}
        queryKey={DECIDED_KEY}
        load={gigssyWebApi.getDecidedPolice}
        rowId={(c) => c.check_id}
        headers={(status) => [
          "Person",
          ...(status === "rejected" ? [] : [status === "expired" ? "Ran out" : "Valid until"]),
          "Note",
          "Decided",
          "Decided by",
          "Sent",
        ]}
        cells={(c, status) => (
          <>
            <td>
              <PersonLink id={c.user_id} name={c.display_name} />
            </td>
            {status !== "rejected" && <td className="mono">{c.valid_until ? day(c.valid_until) : "—"}</td>}
            <td>{c.reviewer_note ?? "—"}</td>
            <td className="mono">{when(c.decided_at)}</td>
            <td>{c.reviewer_name ?? (c.reviewer_id ? `…${shortId(c.reviewer_id)}` : "—")}</td>
            <td className="mono">{when(c.requested_at)}</td>
          </>
        )}
        describeError={describeError}
      />
    </div>
  );
}

function ReviewPanel({
  item,
  opened,
  opening,
  deciding,
  onOpen,
  onHide,
  onTouch,
  onDecide,
}: {
  item: PoliceQueueItem;
  opened: Opened | null;
  opening: boolean;
  deciding: boolean;
  onOpen: () => void;
  onHide: () => void;
  onTouch: () => void;
  onDecide: (v: { clear: boolean; validUntil?: string; note?: string }) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [validUntil, setValidUntil] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!opened) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [opened]);
  const remaining = opened ? secondsLeft(opened.hideAt, now) : 0;

  // The name to compare with the certificate.
  const user = useQuery({
    queryKey: ["admin", "user", item.user_id],
    queryFn: () => gigssyWebApi.getUserDetail(item.user_id),
  });

  const url = opened?.detail.certificate_url ?? null;
  const hasCertificate = opened ? url !== null : item.has_certificate;
  const problem = clearProblem(validUntil, hasCertificate, istToday());
  // No decision before the certificate was opened once. Without one there is nothing to open.
  const ready = opened !== null || !item.has_certificate;
  const trimmed = note.trim() || undefined;

  return (
    // Touching the form picks this check, so a refresh can't move on to another one.
    <section className="split-detail" aria-label="Review police check" onFocusCapture={onTouch}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.125rem" }}>
            {user.data?.display_name ?? item.display_name ?? (user.isError ? "Couldn't load the name" : "Loading the name…")}
          </h2>
          <div className="split-meta">
            {user.data && <span>KYC {label(user.data.kyc_status)}</span>}
            <span>sent {when(item.requested_at)}</span>
            <Link to={`/admin/users/${item.user_id}`}>Open user</Link>
          </div>
        </div>
        {url && <HideTimer remaining={remaining} what="Image hides" onHide={onHide} />}
      </div>

      {!hasCertificate ? (
        <div className="split-gate">
          <p style={{ margin: 0 }}>No certificate was sent with this request.</p>
        </div>
      ) : url && remaining > 0 ? (
        <Certificate key={url} url={storageUrl(url)} />
      ) : (
        <div className="split-gate">
          <p style={{ margin: 0 }}>
            {opened
              ? "The certificate is hidden again. What you typed below is kept. Opening it logs another "
              : "The certificate stays hidden until you open it. Opening logs a "}
            <span className="mono">pii.view</span>.
          </p>
          <button
            type="button"
            className={opened ? "btn btn-outline" : "btn btn-primary"}
            onClick={onOpen}
            disabled={opening || deciding}
          >
            <Eye size={16} aria-hidden /> {opening ? "Opening…" : opened ? "Open again" : "Show the certificate"}
          </button>
        </div>
      )}

      {ready && (
        <>
          <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.875rem" }}>
            Check the full name against the profile, the date, and the police seal.
          </p>
          <label className="field-label">
            Note for the audit log (required to reject; the person doesn't see it)
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} disabled={deciding} />
          </label>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="field-label">
              Valid until
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                disabled={!hasCertificate || deciding}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!problem || deciding}
              onClick={() => onDecide({ clear: true, validUntil, note: trimmed })}
            >
              Approve
            </button>
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={!noteValid(note) || deciding}
              onClick={() => onDecide({ clear: false, note: trimmed })}
            >
              Reject
            </button>
          </div>
          {problem && <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{problem}</p>}
        </>
      )}
    </section>
  );
}

/** Usually a photo from the app. The API also takes PDFs, which an <img> can't show. */
function Certificate({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div style={{ display: "grid", gap: "0.5rem", justifyItems: "start" }}>
      {failed ? (
        <div className="id-image wide missing">This can't be shown here. If it is a PDF, open it in a new tab.</div>
      ) : (
        <img
          src={url}
          alt="Police certificate"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="id-image wide"
        />
      )}
      <a href={url} target="_blank" rel="noopener noreferrer">
        Open full size in a new tab
      </a>
    </div>
  );
}
