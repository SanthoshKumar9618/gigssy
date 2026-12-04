import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError, gigssyWebApi, storageUrl } from "../api/client";
import type { KycQueueItem, KycRejectReason, KycSubmissionDetail } from "../api/types";
import { StatusBadge } from "../components/StatusBadge";
import {
  ID_TYPE_LABEL,
  KYC_SLO_MINUTES,
  REJECT_REASONS,
  SLOT_LABEL,
  ageTone,
  formatAge,
  orderedSlots,
  rejectionIsValid,
  secondsLeft,
  shortId,
} from "./kyc/logic";

const QUEUE_KEY = ["admin", "kyc-queue"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. Another reviewer may have decided it already; the queue has been refreshed.`;
    if (err.status === 403) return "Your account lacks the reviewer role for this action.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

export function KycQueuePage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<KycSubmissionDetail | null>(null);
  const [notice, setNotice] = useState<{ tone: "teal" | "coral"; text: string } | null>(null);

  // The queue holds no images or PII beyond ids, so polling it is safe (no audit rows).
  const queue = useQuery({
    queryKey: QUEUE_KEY,
    queryFn: () => gigssyWebApi.getKycQueue(100),
    refetchInterval: 30_000,
  });

  // Opening writes a pii.view audit row on the server, so it is a deliberate click
  // (a mutation), never a query that could re-run on window focus or re-mount.
  const openSubmission = useMutation({
    mutationFn: (id: string) => gigssyWebApi.openKycSubmission(id),
    onSuccess: (detail) => {
      setNotice(null);
      setOpen(detail);
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  function onDecided(text: string) {
    setOpen(null);
    setNotice({ tone: "teal", text });
    void queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
  }

  function onDecisionError(err: unknown) {
    setNotice({ tone: "coral", text: describeError(err) });
    if (err instanceof ApiError && err.status === 409) {
      setOpen(null);
      void queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
    }
  }

  const items = queue.data?.items ?? [];
  const oldest = queue.data?.oldest_age_minutes ?? 0;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>KYC review queue</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Oldest first. Opening a submission shows the ID images for 60 seconds and records a{" "}
            <span className="mono">pii.view</span> in the audit log.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
          <StatusBadge label={`${items.length} waiting`} tone="ink" />
          <StatusBadge label={`oldest ${formatAge(oldest)}`} tone={ageTone(oldest)} />
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void queue.refetch()}
            disabled={queue.isFetching}
            title="Refresh queue"
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <RefreshCw size={14} /> {queue.isFetching ? "Refreshing" : "Refresh"}
          </button>
        </div>
      </div>

      {oldest >= KYC_SLO_MINUTES && (
        <div className="card" style={{ borderColor: "var(--color-coral)", background: "var(--color-coral-soft)" }}>
          The oldest submission has waited over 2 hours, past the promise the app makes to users. Clear it first.
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="card"
          style={{
            borderColor: notice.tone === "teal" ? "var(--color-teal)" : "var(--color-coral)",
            background: notice.tone === "teal" ? "var(--color-teal-soft)" : "var(--color-coral-soft)",
          }}
        >
          {notice.text}
        </div>
      )}

      {open && (
        <ReviewPanel
          key={open.submission_id}
          detail={open}
          onClose={() => setOpen(null)}
          onReopen={() => openSubmission.mutate(open.submission_id)}
          onDecided={onDecided}
          onError={onDecisionError}
        />
      )}

      <div className="card" style={{ overflowX: "auto" }}>
        {queue.isError ? (
          <p style={{ margin: 0, color: "#9f1239" }}>Couldn't load the queue: {describeError(queue.error)}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Waiting</th>
                <th>ID type</th>
                <th>Applicant</th>
                <th>Submitted</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {queue.isLoading ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", color: "var(--color-ink-muted)" }}>
                    Loading…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", color: "var(--color-ink-muted)" }}>
                    Queue clear: nothing to review.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <QueueRow
                    key={item.submission_id}
                    item={item}
                    isOpen={open?.submission_id === item.submission_id}
                    opening={openSubmission.isPending && openSubmission.variables === item.submission_id}
                    onOpen={() => openSubmission.mutate(item.submission_id)}
                  />
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function QueueRow({
  item,
  isOpen,
  opening,
  onOpen,
}: {
  item: KycQueueItem;
  isOpen: boolean;
  opening: boolean;
  onOpen: () => void;
}) {
  return (
    <tr style={isOpen ? { background: "var(--color-teal-soft)" } : undefined}>
      <td>
        <StatusBadge label={formatAge(item.age_minutes)} tone={ageTone(item.age_minutes)} />
      </td>
      <td>{ID_TYPE_LABEL[item.id_type]}</td>
      <td className="mono" title={item.user_id}>
        …{shortId(item.user_id)}
      </td>
      <td className="mono">{item.submitted_at ? new Date(item.submitted_at).toLocaleString() : "—"}</td>
      <td style={{ textAlign: "right" }}>
        <button type="button" className="btn btn-teal" onClick={onOpen} disabled={opening}>
          {opening ? "Opening…" : isOpen ? "Open again" : "Review"}
        </button>
      </td>
    </tr>
  );
}

function ReviewPanel({
  detail,
  onClose,
  onReopen,
  onDecided,
  onError,
}: {
  detail: KycSubmissionDetail;
  onClose: () => void;
  onReopen: () => void;
  onDecided: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [expiresAt] = useState(() => Date.now() + detail.urls_expire_in_seconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [reason, setReason] = useState<KycRejectReason | "">("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = secondsLeft(expiresAt, now);

  // Name to compare against the ID (reject reason "mismatch_name"). Public, no PII.
  const profile = useQuery({
    queryKey: ["public-profile", detail.user_id],
    queryFn: () => gigssyWebApi.getPublicProfile(detail.user_id),
    retry: false,
  });

  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      gigssyWebApi.decideKyc(detail.submission_id, approve ? { approve: true } : { approve: false, reject_reason: reason || undefined, note: note.trim() || undefined }),
    onSuccess: (result) =>
      onDecided(
        result.status === "approved"
          ? `Approved …${shortId(detail.submission_id)}. The user's badge turns "verified" within seconds.`
          : `Rejected …${shortId(detail.submission_id)} (${result.reject_reason}). The user sees the reason and can resubmit.`
      ),
    onError,
  });

  return (
    <section className="card" aria-label="Review submission" style={{ display: "grid", gap: "1rem", borderColor: "var(--color-teal)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{profile.data?.display_name ?? "Applicant"}</h2>
          <div style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>
            {ID_TYPE_LABEL[detail.id_type]} ending <span className="mono">{detail.id_last4}</span> · submission{" "}
            <span className="mono">…{shortId(detail.submission_id)}</span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <StatusBadge label={remaining > 0 ? `images expire in ${remaining}s` : "images expired"} tone={remaining > 15 ? "teal" : remaining > 0 ? "amber" : "coral"} />
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {remaining > 0 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.75rem" }}>
          {orderedSlots(detail.image_urls).map(([slot, url]) => (
            <figure key={slot} style={{ margin: 0, display: "grid", gap: "0.35rem" }}>
              <SignedImage url={url} label={SLOT_LABEL[slot] ?? slot} />
              <figcaption style={{ fontSize: "0.8rem", color: "var(--color-ink-muted)" }}>{SLOT_LABEL[slot] ?? slot}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <span>The image links expired (60 s), as designed.</span>
          <button type="button" className="btn btn-outline" onClick={onReopen}>
            Open again (logs another pii.view)
          </button>
        </div>
      )}

      <div style={{ display: "grid", gap: "0.6rem", borderTop: "1px solid var(--color-border)", paddingTop: "0.9rem" }}>
        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="btn btn-teal" disabled={decide.isPending} onClick={() => decide.mutate(true)}>
            Approve: ID and selfie match
          </button>
          <span style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>or reject with a reason:</span>
          <select
            aria-label="Reject reason"
            value={reason}
            onChange={(e) => setReason(e.target.value as KycRejectReason | "")}
            style={{ padding: "0.45rem", borderRadius: "var(--radius-sm)" }}
          >
            <option value="">Choose a reason…</option>
            {REJECT_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-coral"
            disabled={decide.isPending || !rejectionIsValid(reason, note)}
            onClick={() => decide.mutate(false)}
          >
            Reject
          </button>
        </div>
        <textarea
          aria-label="Note for the audit trail"
          placeholder={reason === "other" ? "Required for 'Other': what's wrong?" : "Optional note (kept in the audit trail)"}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          style={{ padding: "0.5rem", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", fontFamily: "inherit" }}
        />
      </div>
    </section>
  );
}

/** Signed, short-lived links (cloud storage, or the API's own dev storage when run locally). */
function SignedImage({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const box = { aspectRatio: "4 / 3", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "#f4f1ea" } as const;
  if (failed) {
    return (
      <div style={{ ...box, display: "grid", placeItems: "center", padding: "0.75rem", textAlign: "center", fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>
        Image not available. The link may have expired (60 s): close and open the submission again. Uploads made before the local file storage existed have no file.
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
