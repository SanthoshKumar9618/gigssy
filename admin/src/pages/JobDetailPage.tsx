import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Muted, Section } from "../components/Section";
import { ShareButton } from "../components/ShareButton";
import { StatusBadge } from "../components/StatusBadge";
import {
  applicationTone,
  canStaffCancel,
  cancelReasonProblem,
  type Correction,
  CORRECTIONS,
  correctionsFor,
  jobTone,
  payLine,
} from "./jobs/logic";
import { label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "No job with this id.";
    if (err.status === 403) return `${err.message}.`;
    if (err.status === 409) return `${err.message}.`;
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** One gig for staff (F2.7): facts, applicants, status history, staff actions, audited cancel. */
export function JobDetailPage() {
  const { jobId = "" } = useParams();
  return <JobDetail key={jobId} jobId={jobId} />; // another gig starts with a closed, empty form
}

function JobDetail({ jobId }: { jobId: string }) {
  const [cancelling, setCancelling] = useState(false); // the cancel form
  const [correcting, setCorrecting] = useState<Correction | null>(null); // or one of these (A6)
  const auth = useAuth();
  const isAdmin = auth.state.status === "authenticated" && auth.state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);

  const job = useQuery({
    queryKey: ["admin", "job", jobId],
    queryFn: () => gigssyWebApi.getAdminJob(jobId),
    enabled: !!jobId,
  });

  const cancel = useMutation({
    mutationFn: () => gigssyWebApi.staffCancelJob(jobId, reason.trim()),
    onSuccess: (detail) => {
      queryClient.setQueryData(["admin", "job", jobId], detail);
      void queryClient.invalidateQueries({ queryKey: ["admin", "jobs"] });
      setReason("");
      setTouched(false);
      setCancelling(false);
    },
  });

  if (job.isLoading) return <p>Loading job…</p>;
  if (job.isError || !job.data) {
    return (
      <p role="alert">
        {describeError(job.error)} <Link to="/admin/jobs">Back to Jobs</Link>
      </p>
    );
  }
  const j = job.data;
  const problem = cancelReasonProblem(reason);

  const live = canStaffCancel(j.status);
  const corrections = isAdmin ? correctionsFor(j) : [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <Link to="/admin/jobs" style={{ fontWeight: 600 }}>
        ← Jobs
      </Link>
      <div className="detail-head">
        <div>
          <div className="detail-line">
            <StatusBadge label={label(j.status)} tone={jobTone(j.status)} />
            <StatusBadge label={label(j.urgency)} tone={j.urgency === "urgent" ? "coral" : "ink"} />
            <StatusBadge label={label(j.category)} />
            {j.hidden_at && <StatusBadge label="hidden" tone="coral" />}
          </div>
          <h1>{j.title}</h1>
          <div className="detail-line">
            <span>
              Posted by <Link to={`/admin/users/${j.client_id}`}>{j.client_name ?? "Client"}</Link> · {when(j.created_at)}
            </span>
            <span className="mono">{j.job_id}</span>
          </div>
        </div>
        <div style={{ display: "flex", flex: "none", flexWrap: "wrap", gap: "0.5rem" }}>
          <ShareButton title={j.title} text={`Gigssy gig: ${j.title} (${label(j.status)}), ${j.area_label}, ${when(j.starts_at)}`} />
          {corrections.map((c) => (
            <button
              key={c}
              type="button"
              className="btn btn-outline"
              aria-expanded={correcting === c}
              onClick={() => {
                setCancelling(false);
                setCorrecting(correcting === c ? null : c);
              }}
            >
              {correcting === c ? "Close" : CORRECTIONS[c].open}
            </button>
          ))}
          {live && isAdmin && (
            <button
              type="button"
              className="btn btn-danger-outline"
              aria-expanded={cancelling}
              onClick={() => {
                setCorrecting(null);
                setCancelling(!cancelling);
              }}
            >
              {cancelling ? "Close" : "Cancel job…"}
            </button>
          )}
        </div>
      </div>

      {correcting && corrections.includes(correcting) && (
        <CorrectForm key={correcting} jobId={jobId} what={correcting} onDone={() => setCorrecting(null)} />
      )}

      {live && !isAdmin && <Muted>Only admins can cancel jobs. Reviewers moderate KYC.</Muted>}

      {live && isAdmin && cancelling && (
        <Section title="Cancel this job">
          <form
            aria-label="Cancel this job"
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (!problem && window.confirm(`Cancel “${j.title}”? The client and applicants are told, and a contact fee paid before plans is refunded.`)) {
                cancel.mutate();
              }
            }}
            style={{ display: "grid", gap: "0.75rem" }}
          >
            <label className="field-label">
              Reason (kept in the audit log)
              <textarea
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Duplicate of another post"
              />
            </label>
            {touched && problem && (
              <small role="alert" style={{ color: "var(--color-coral-ink)" }}>
                {problem}
              </small>
            )}
            {cancel.isError && (
              <small role="alert" style={{ color: "var(--color-coral-ink)" }}>
                {describeError(cancel.error)}
              </small>
            )}
            <div>
              <button type="submit" className="btn btn-coral" disabled={cancel.isPending}>
                {cancel.isPending ? "Cancelling…" : "Cancel job"}
              </button>
            </div>
          </form>
        </Section>
      )}

      <section className="card" aria-label="Gig facts">
        <dl className="facts">
          <div>
            <dt>Starts</dt>
            <dd>
              {when(j.starts_at)}
              <small>until {when(j.ends_at)}</small>
            </dd>
          </div>
          <div>
            <dt>Area</dt>
            <dd>
              {j.area_label}
              <small>{j.city_code}</small>
            </dd>
          </div>
          <div>
            <dt>Pay</dt>
            <dd>{payLine(j.pay_paise, j.pay_unit, j.pay_note)}</dd>
          </div>
          <div>
            <dt>Spots</dt>
            <dd>
              {j.filled_slots} of {j.slots} filled
            </dd>
          </div>
          {j.cancelled_at && (
            <div>
              <dt>Cancelled</dt>
              <dd>{when(j.cancelled_at)}</dd>
            </div>
          )}
          {j.hidden_at && (
            <div>
              <dt>Hidden by staff</dt>
              <dd>{when(j.hidden_at)}</dd>
            </div>
          )}
          {j.completed_at && (
            <div>
              <dt>Completed</dt>
              <dd>{when(j.completed_at)}</dd>
            </div>
          )}
        </dl>
      </section>

      <div className="detail-cols">
        <div className="detail-col">
          <Section title="Applicants" aside={`${j.applications_count} applied`}>
            {j.applicants.length === 0 ? (
              <Muted>Nobody has applied.</Muted>
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Freelancer</th>
                      <th>Status</th>
                      <th>Applied</th>
                      <th>Decided</th>
                      <th>Unlocked</th>
                      <th title="The worker said so; the app sends no location">Says arrived</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {j.applicants.map((a) => (
                      <tr key={a.application_id}>
                        <td>
                          <Link to={`/admin/users/${a.freelancer_id}`} style={{ fontWeight: 600 }}>
                            {a.display_name ?? "Freelancer"}
                          </Link>
                        </td>
                        <td>
                          <StatusBadge label={label(a.status)} tone={applicationTone(a.status)} />
                        </td>
                        <td>{when(a.applied_at)}</td>
                        <td>{when(a.decided_at)}</td>
                        <td>{when(a.unlocked_at)}</td>
                        <td>{when(a.arrived_at)}</td>
                        <td>{a.note ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Description">
            <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{j.description}</p>
          </Section>
        </div>

        <div className="detail-col">
          <Section title="Status history">
            {j.history.length === 0 ? (
              <Muted>No status changes recorded.</Muted>
            ) : (
              <ol className="trail">
                {j.history.map((h, i) => (
                  <li key={`${h.changed_at}-${i}`} data-current={i === j.history.length - 1}>
                    {h.from_status ? `${label(h.from_status)} → ` : "created as "}
                    <strong>{label(h.to_status)}</strong>
                    <small>{when(h.changed_at)}</small>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title="Staff actions">
            {j.staff_actions.length === 0 ? (
              <Muted>No staff action on this job.</Muted>
            ) : (
              <ul className="trail">
                {j.staff_actions.map((x, i) => (
                  <li key={`${x.at}-${i}`}>
                    <strong>{x.action}</strong>
                    {typeof x.data.reason === "string" && <div>“{x.data.reason}”</div>}
                    <small>{when(x.at)}</small>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

/** Put back, hide or show (A6): one reason for the audit log, one button. */
function CorrectForm({ jobId, what, onDone }: { jobId: string; what: Correction; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const problem = cancelReasonProblem(reason);
  const words = CORRECTIONS[what];
  const save = useMutation({
    mutationFn: () => gigssyWebApi.staffCorrectJob(jobId, what, reason.trim()),
    onSuccess: (detail) => {
      queryClient.setQueryData(["admin", "job", jobId], detail);
      void queryClient.invalidateQueries({ queryKey: ["admin", "jobs"] });
      onDone();
    },
  });
  return (
    <Section title={words.title}>
      <form
        aria-label={words.title}
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (!problem && !save.isPending) save.mutate();
        }}
        style={{ display: "grid", gap: "0.75rem" }}
      >
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{words.what}</p>
        <label className="field-label">
          Reason (kept in the audit log)
          <textarea rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {((touched && problem) || save.isError) && (
          <small role="alert" style={{ color: "var(--color-coral-ink)" }}>
            {problem ?? describeError(save.error)}
          </small>
        )}
        <div>
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : words.confirm}
          </button>
        </div>
      </form>
    </Section>
  );
}
