import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, IdCard, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi, storageUrl } from "../api/client";
import type {
  KycCheckResult,
  KycDecision,
  KycQueueItem,
  KycQueueResponse,
  KycRejectReason,
  KycSubmissionDetail,
} from "../api/types";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { neighbour, shortcutKey } from "../components/shortcuts";
import { StatusBadge } from "../components/StatusBadge";
import {
  APPROVE_CHECKS,
  HOSTED_APPROVE_CHECKS,
  HOSTED_REJECT_REASONS,
  KYC_SLO_MINUTES,
  REJECT_REASONS,
  SLOT_LABEL,
  ageTone,
  checkLabel,
  checkTone,
  formatAge,
  isHosted,
  orderedSlots,
  rejectionIsValid,
  queueTitle,
  secondsLeft,
  shortId,
  whyInReview,
} from "./kyc/logic";
import { when } from "./users/logic";

const QUEUE_KEY = ["admin", "kyc-queue"] as const;
const KEYS = [
  ["J", "next"],
  ["K", "previous"],
  ["O", "show images / results"],
  ["A", "approve"],
  ["R", "reject"],
] as const;
const submissionId = (item: KycQueueItem) => item.submission_id;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. Another reviewer may have decided it already; the queue has been refreshed.`;
    if (err.status === 403) return "Your account lacks the reviewer role for this action.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** An opened submission and the moment its images must disappear (0 = hidden by hand). */
interface Opened {
  detail: KycSubmissionDetail;
  hideAt: number;
}

/**
 * KYC review: the queue on the left, one submission on the right.
 * Keys: J next, K previous, O show the images, A approve, R reject.
 */
export function KycQueuePage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<KycQueueItem | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null); // always of `selected`
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  // The queue holds no images or PII beyond ids, so polling it is safe (no audit rows).
  const queue = useQuery({
    queryKey: QUEUE_KEY,
    queryFn: () => gigssyWebApi.getKycQueue(100),
    refetchInterval: 30_000,
  });
  const items = queue.data?.items ?? [];
  const oldest = queue.data?.oldest_age_minutes ?? 0;

  // A poll may drop the one being reviewed (someone else decided it). Never swap another person
  // in under the reviewer's hands: keep it, and the server answers 409 if they decide it.
  const listed = selected && items.find((i) => i.submission_id === selected.submission_id);
  const current = listed ?? (opened ? selected : null) ?? items[0] ?? null;

  // The last submission asked for. A slow answer for another one is dropped.
  const wanted = useRef<string | null>(null);

  // Opening writes a pii.view audit row on the server, so it is a deliberate click or key
  // (a mutation), never a query that could re-run on window focus, and never part of J / K.
  const openSubmission = useMutation({
    mutationFn: (item: KycQueueItem) => gigssyWebApi.openKycSubmission(item.submission_id),
    onSuccess: (detail, item) => {
      if (wanted.current !== item.submission_id) return;
      setOpened({ detail, hideAt: Date.now() + detail.urls_expire_in_seconds * 1000 });
    },
    onError: (err, item) => {
      if (wanted.current === item.submission_id) setNotice({ tone: "coral", text: describeError(err) });
    },
  });
  const opening = openSubmission.isPending && openSubmission.variables.submission_id === current?.submission_id;

  /** Takes a decided submission off the list at once and moves to the one after it. */
  function leave(id: string) {
    wanted.current = null;
    setSelected(neighbour(items, id, submissionId));
    setOpened(null);
    queryClient.setQueryData<KycQueueResponse>(
      QUEUE_KEY,
      (old) => old && { ...old, items: old.items.filter((i) => i.submission_id !== id) }
    );
    void queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] }); // the count in the menu
  }

  const decide = useMutation({
    mutationFn: (v: { id: string; decision: KycDecision }) => gigssyWebApi.decideKyc(v.id, v.decision),
    onSuccess: (result, v) => {
      setNotice({
        tone: "teal",
        text:
          result.status === "approved"
            ? `Approved …${shortId(v.id)}. The user's badge turns "verified" within seconds.`
            : `Rejected …${shortId(v.id)} (${result.reject_reason}). The user sees the reason and can resubmit.`,
      });
      leave(v.id);
    },
    onError: (err, v) => {
      setNotice({ tone: "coral", text: describeError(err) });
      if (err instanceof ApiError && err.status === 409) leave(v.id);
    },
  });

  function select(item: KycQueueItem) {
    if (decide.isPending || item.submission_id === current?.submission_id) return;
    wanted.current = null;
    setSelected(item);
    setOpened(null);
  }

  function open() {
    if (!current || decide.isPending || opening) return;
    wanted.current = current.submission_id;
    setSelected(current);
    setNotice(null);
    openSubmission.mutate(current);
  }

  // No dependency list: the handler always sees the newest queue and selection.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const key = shortcutKey(e);
      if (key === "o") {
        // While the images show, another press would only add a second audit row.
        if (!opened || secondsLeft(opened.hideAt, Date.now()) === 0) open();
      } else if (key === "j" || key === "k") {
        const i = items.findIndex((x) => x.submission_id === current?.submission_id);
        const next = items[key === "j" ? i + 1 : i - 1];
        if (next) select(next);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={IdCard} title="KYC review">
          Oldest first. Opening a submission shows the ID images for 60 seconds (or, for DigiLocker, the check
          results) and records a <span className="mono">pii.view</span> in the audit log.
        </PageTitle>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          <StatusBadge label={`${items.length} waiting`} tone="ink" />
          <StatusBadge label={`oldest ${formatAge(oldest)} · target 2h`} tone={ageTone(oldest)} />
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void queue.refetch()}
            disabled={queue.isFetching}
            title="Refresh queue"
          >
            <RefreshCw size={16} /> {queue.isFetching ? "Refreshing" : "Refresh"}
          </button>
        </div>
      </div>

      {oldest >= KYC_SLO_MINUTES && (
        <div className="card" style={{ borderColor: "var(--color-coral)", background: "var(--color-coral-soft)" }}>
          The oldest submission has waited over 2 hours, past the promise the app makes to users. Clear it first.
        </div>
      )}

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {queue.isError && (
        <p role="alert" className="card" style={{ margin: 0 }}>
          Couldn't load the queue: {describeError(queue.error)}
        </p>
      )}

      {queue.isLoading ? (
        <p className="card" style={{ margin: 0 }}>
          Loading…
        </p>
      ) : current ? (
        <div className="split">
          <section className="split-list" aria-label="Queue">
            <div className="split-rows">
              {items.map((item) => (
                <QueueRow
                  key={item.submission_id}
                  item={item}
                  current={item.submission_id === current.submission_id}
                  disabled={decide.isPending}
                  onSelect={() => select(item)}
                />
              ))}
            </div>
            <p className="split-keys">
              {KEYS.map(([key, does]) => (
                <span key={key}>
                  <kbd>{key}</kbd> {does}
                </span>
              ))}
            </p>
          </section>
          <ReviewPanel
            key={current.submission_id}
            item={current}
            opened={opened}
            opening={opening}
            deciding={decide.isPending}
            onOpen={open}
            onHide={() => setOpened(opened && { ...opened, hideAt: 0 })}
            onDecide={(decision) => decide.mutate({ id: current.submission_id, decision })}
          />
        </div>
      ) : queue.data ? (
        <p className="card" style={{ margin: 0, color: "var(--color-ink-muted)" }}>
          Queue clear: nothing to review.
        </p>
      ) : null}
    </div>
  );
}

function QueueRow({
  item,
  current,
  disabled,
  onSelect,
}: {
  item: KycQueueItem;
  current: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: "nearest" }); // J / K past the visible part
  }, [current]);
  return (
    <button
      ref={ref}
      type="button"
      className="split-row"
      aria-current={current ? "true" : undefined}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="split-row-top">
        <strong>{queueTitle(item)}</strong>
        <span className="mono" style={{ color: `var(--color-${ageTone(item.age_minutes)}-ink)` }}>
          {formatAge(item.age_minutes)}
        </span>
      </span>
      <span className="split-row-sub">
        <span className="mono" title={item.user_id}>
          …{shortId(item.user_id)}
        </span>{" "}
        · {when(item.submitted_at)}
      </span>
    </button>
  );
}

function ReviewPanel({
  item,
  opened,
  opening,
  deciding,
  onOpen,
  onHide,
  onDecide,
}: {
  item: KycQueueItem;
  opened: Opened | null;
  opening: boolean;
  deciding: boolean;
  onOpen: () => void;
  onHide: () => void;
  onDecide: (decision: KycDecision) => void;
}) {
  // K3: a hosted check has no images: the reviewer decides on the provider's results.
  const hosted = isHosted(item) || isHosted(opened?.detail ?? {});
  const approveList: readonly string[] = hosted ? HOSTED_APPROVE_CHECKS : APPROVE_CHECKS;
  const reasons = hosted ? HOSTED_REJECT_REASONS : REJECT_REASONS;
  const [now, setNow] = useState(() => Date.now());
  const [checks, setChecks] = useState<boolean[]>(() => approveList.map(() => false));
  // The list depends on the method: start again if the opened detail says otherwise.
  const listSize = approveList.length;
  useEffect(() => setChecks(Array.from({ length: listSize }, () => false)), [listSize]);
  const [reason, setReason] = useState<KycRejectReason | "">("");
  const [note, setNote] = useState("");
  const reasonsRef = useRef<HTMLFieldSetElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!opened) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [opened]);
  const remaining = opened ? secondsLeft(opened.hideAt, now) : 0;

  // Name to compare against the ID (reject reason "mismatch_name"). Public, no PII.
  const profile = useQuery({
    queryKey: ["public-profile", item.user_id],
    queryFn: () => gigssyWebApi.getPublicProfile(item.user_id),
    retry: false,
  });

  // No decision before the images were opened once; afterwards it stays, even when they hide.
  const ready = opened !== null && !deciding;
  const allChecked = checks.length === approveList.length && checks.every(Boolean);
  const canApprove = ready && allChecked;
  const canReject = ready && rejectionIsValid(reason, note);

  function approve() {
    if (canApprove) onDecide({ approve: true });
  }

  function reject() {
    if (canReject) onDecide({ approve: false, reject_reason: reason || undefined, note: note.trim() || undefined });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!ready) return;
      const key = shortcutKey(e);
      if (key === "a") approve();
      if (key !== "r") return;
      if (canReject) {
        reject();
        return;
      }
      // Not ready to reject: go to what is missing. preventDefault keeps the "r" out of the note.
      e.preventDefault();
      if (reason) noteRef.current?.focus();
      else reasonsRef.current?.querySelector("input")?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <section className="split-detail" aria-label="Review submission">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.25rem" }}>{profile.data?.display_name ?? "Applicant"}</h2>
          <div style={{ color: "var(--color-ink-muted)", fontSize: "0.8125rem" }}>
            {queueTitle(item)}
            {opened?.detail.id_last4 && (
              <>
                {" "}
                ending <span className="mono">{opened.detail.id_last4}</span>
              </>
            )}{" "}
            · submission <span className="mono">…{shortId(item.submission_id)}</span> ·{" "}
            <Link to={`/admin/users/${item.user_id}`}>Open user</Link>
          </div>
        </div>
        {opened && !hosted && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <StatusBadge
              label={remaining > 0 ? `images hide in ${remaining} s` : "images hidden"}
              tone={remaining > 15 ? "teal" : remaining > 0 ? "amber" : "coral"}
            />
            {remaining > 0 && (
              <button type="button" className="btn btn-outline" onClick={onHide}>
                Hide now
              </button>
            )}
          </div>
        )}
      </div>

      {hosted && opened ? (
        <HostedChecks detail={opened.detail} />
      ) : hosted ? (
        <div className="split-gate">
          <p style={{ margin: 0 }}>
            Verified on the provider's page: no images, only the result of each check. Opening logs a{" "}
            <span className="mono">pii.view</span>.
          </p>
          <button type="button" className="btn btn-primary" onClick={onOpen} disabled={opening || deciding}>
            <Eye size={16} aria-hidden /> {opening ? "Opening…" : "Show the check results"} <kbd>O</kbd>
          </button>
        </div>
      ) : opened && remaining > 0 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.75rem" }}>
          {orderedSlots(opened.detail.image_urls).map(([slot, url]) => (
            <figure key={slot} style={{ margin: 0, display: "grid", gap: "0.35rem" }}>
              <SignedImage url={url} label={SLOT_LABEL[slot] ?? slot} />
              <figcaption style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--color-ink-muted)" }}>
                {SLOT_LABEL[slot] ?? slot}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div className="split-gate">
          <p style={{ margin: 0 }}>
            {opened
              ? "The images are hidden again. Opening them logs another "
              : "The ID images stay hidden until you open them. Opening logs a "}
            <span className="mono">pii.view</span>.
          </p>
          <button
            type="button"
            className={opened ? "btn btn-outline" : "btn btn-primary"}
            onClick={onOpen}
            disabled={opening || deciding}
          >
            <Eye size={16} aria-hidden /> {opening ? "Opening…" : opened ? "Open again" : "Show the images"} <kbd>O</kbd>
          </button>
        </div>
      )}

      {opened && (
        <div className="split-decide">
          <fieldset className="check-box" disabled={deciding}>
            <legend>Check before you approve</legend>
            {approveList.map((text, i) => (
              <label key={text}>
                <input
                  type="checkbox"
                  checked={checks[i]}
                  onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))}
                />
                <span>{text}</span>
              </label>
            ))}
          </fieldset>

          <div style={{ display: "grid", gap: "0.75rem", alignContent: "start" }}>
            <button type="button" className="btn btn-teal" style={{ minHeight: 48 }} disabled={!canApprove} onClick={approve}>
              Approve <kbd>A</kbd>
            </button>
            {!allChecked && (
              <small style={{ color: "var(--color-ink-muted)" }}>Tick all {approveList.length} checks to approve.</small>
            )}
            <fieldset ref={reasonsRef} className="reason-chips" disabled={deciding}>
              <legend>Or reject with a reason the user will see</legend>
              {reasons.map((r) => (
                <label key={r.value}>
                  <input
                    type="radio"
                    name="reject-reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <textarea
              ref={noteRef}
              aria-label="Note for the audit trail"
              placeholder={reason === "other" ? "Required for 'Other': what's wrong?" : "Optional note (kept in the audit trail)"}
              value={note}
              maxLength={500}
              disabled={deciding}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              style={{ padding: "0.6rem" }}
            />
            <button type="button" className="btn btn-danger-outline" disabled={!canReject} onClick={reject}>
              Reject <kbd>R</kbd>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** K3: the provider's result for each check, with scores. Staff only: the app shows no scores. */
function HostedChecks({ detail }: { detail: KycSubmissionDetail }) {
  const checks: KycCheckResult[] = detail.checks ?? [];
  const limits = detail.face_match_limits;
  const why = whyInReview(checks, limits);
  return (
    <div className="card" style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ color: "var(--color-ink-muted)", fontSize: "0.8125rem" }}>
        Provider <span className="mono">{detail.provider ?? "unknown"}</span>
        {detail.submitted_at ? <> · started {when(detail.submitted_at)}</> : null}
      </div>
      {checks.length === 0 ? (
        <p style={{ margin: 0 }}>The provider sent no check results. Reject with "Other" and ask for ID photos.</p>
      ) : (
        <table className="table" aria-label="Check results">
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Result</th>
              <th scope="col">Score</th>
              <th scope="col">Provider code</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((c) => (
              <tr key={c.check_type}>
                <td>{checkLabel(c.check_type)}</td>
                <td>
                  <StatusBadge label={c.status} tone={checkTone(c, limits)} />
                </td>
                <td className="mono">{c.score ?? "–"}</td>
                <td className="mono">{c.result_code ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {why && (
        <p style={{ margin: 0, fontWeight: 600 }} role="note">
          {why}
        </p>
      )}
    </div>
  );
}

/** Signed, short-lived links (cloud storage, or the API's own dev storage when run locally). */
function SignedImage({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const box = {
    aspectRatio: "4 / 3",
    borderRadius: "12px",
    border: "1px solid var(--color-border)",
    background: "var(--color-neutral-soft)",
  } as const;
  if (failed) {
    return (
      <div style={{ ...box, display: "grid", placeItems: "center", padding: "0.75rem", textAlign: "center", fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>
        Image not available. The link may have expired (60 s): hide the images and open them again. Uploads made before
        the local file storage existed have no file.
      </div>
    );
  }
  return (
    <img
      src={storageUrl(url)}
      alt={label}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      style={{ ...box, width: "100%", objectFit: "cover" }}
    />
  );
}
