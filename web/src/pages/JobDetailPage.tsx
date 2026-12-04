import { useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { StatusBadge } from "../components/StatusBadge";
import { applicationTone, canStaffCancel, cancelReasonProblem, jobTone, payLine } from "./jobs/logic";
import { label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "No job with this id.";
    if (err.status === 403) return "Only admins can do this.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card" style={{ display: "grid", gap: "0.75rem", overflowX: "auto" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{title}</h2>
      {children}
    </section>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{children}</p>;
}

/** One gig for staff (F2.7): facts, applicants, status history, staff actions, audited cancel. */
export function JobDetailPage() {
  const { jobId = "" } = useParams();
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

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div>
        <Link to="/admin/jobs">← Jobs</Link>
        <h1 style={{ margin: "0.5rem 0 0.25rem" }}>{j.title}</h1>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <StatusBadge label={label(j.status)} tone={jobTone(j.status)} />
          <span style={{ color: "var(--color-ink-muted)" }}>
            {label(j.category)} · {j.area_label} ({j.city_code}) · {label(j.urgency)}
          </span>
        </div>
      </div>

      <Section title="Gig">
        <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "0.35rem 1rem", margin: 0 }}>
          <dt>Client</dt>
          <dd style={{ margin: 0 }}>
            <Link to={`/admin/users/${j.client_id}`}>{j.client_name ?? "Client"}</Link>
          </dd>
          <dt>Pay</dt>
          <dd style={{ margin: 0 }}>{payLine(j.pay_paise, j.pay_unit, j.pay_note)}</dd>
          <dt>When</dt>
          <dd style={{ margin: 0 }}>
            {when(j.starts_at)} – {when(j.ends_at)}
          </dd>
          <dt>Slots</dt>
          <dd style={{ margin: 0 }}>
            {j.filled_slots} of {j.slots} filled · {j.applications_count} applied
          </dd>
          <dt>Posted</dt>
          <dd style={{ margin: 0 }}>{when(j.created_at)}</dd>
          {j.cancelled_at && (
            <>
              <dt>Cancelled</dt>
              <dd style={{ margin: 0 }}>{when(j.cancelled_at)}</dd>
            </>
          )}
          {j.completed_at && (
            <>
              <dt>Completed</dt>
              <dd style={{ margin: 0 }}>{when(j.completed_at)}</dd>
            </>
          )}
        </dl>
        <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{j.description}</p>
      </Section>

      <Section title={`Applicants (${j.applicants.length})`}>
        {j.applicants.length === 0 ? (
          <Muted>Nobody has applied.</Muted>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Freelancer</th>
                <th>Status</th>
                <th>Applied</th>
                <th>Decided</th>
                <th>Unlocked</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {j.applicants.map((a) => (
                <tr key={a.application_id}>
                  <td>
                    <Link to={`/admin/users/${a.freelancer_id}`}>{a.display_name ?? "Freelancer"}</Link>
                  </td>
                  <td>
                    <StatusBadge label={label(a.status)} tone={applicationTone(a.status)} />
                  </td>
                  <td>{when(a.applied_at)}</td>
                  <td>{when(a.decided_at)}</td>
                  <td>{when(a.unlocked_at)}</td>
                  <td>{a.note ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Status history">
        {j.history.length === 0 ? (
          <Muted>No status changes recorded.</Muted>
        ) : (
          <ol style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {j.history.map((h, i) => (
              <li key={`${h.changed_at}-${i}`}>
                {h.from_status ? `${label(h.from_status)} → ` : "created as "}
                <strong>{label(h.to_status)}</strong> · {when(h.changed_at)}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Staff actions">
        {j.staff_actions.length === 0 ? (
          <Muted>No staff action on this job.</Muted>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {j.staff_actions.map((x, i) => (
              <li key={`${x.at}-${i}`}>
                <strong>{x.action}</strong> · {when(x.at)}
                {typeof x.data.reason === "string" ? ` · “${x.data.reason}”` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {canStaffCancel(j.status) && (
        <Section title="Cancel this job">
          {!isAdmin ? (
            <Muted>Only admins can cancel jobs. Reviewers moderate KYC.</Muted>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setTouched(true);
                if (!problem && window.confirm(`Cancel “${j.title}”? The client and applicants are told, and paid unlocks are refunded.`)) {
                  cancel.mutate();
                }
              }}
              style={{ display: "grid", gap: "0.5rem" }}
            >
              <label htmlFor="cancel-reason" style={{ fontWeight: 600 }}>
                Reason (kept in the audit log)
              </label>
              <textarea
                id="cancel-reason"
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Duplicate of another post"
                style={{ padding: "0.6rem", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)" }}
              />
              {touched && problem && (
                <small role="alert" style={{ color: "var(--color-coral-ink, #b42318)" }}>
                  {problem}
                </small>
              )}
              {cancel.isError && (
                <small role="alert" style={{ color: "var(--color-coral-ink, #b42318)" }}>
                  {describeError(cancel.error)}
                </small>
              )}
              <div>
                <button type="submit" className="btn btn-coral" disabled={cancel.isPending}>
                  {cancel.isPending ? "Cancelling…" : "Cancel job"}
                </button>
              </div>
            </form>
          )}
        </Section>
      )}
    </div>
  );
}
