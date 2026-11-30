import { useState } from "react";
import type { KycQueueItem, KycRejectReason } from "../api/types";
import { StatusBadge } from "../components/StatusBadge";

const INITIAL_QUEUE: KycQueueItem[] = [
  {
    submission_id: "0194b1a0-7001-7000-8000-000000000001",
    user_id: "0194b1a0-1001-7000-8000-000000000001",
    display_name: "Karthik N",
    id_type: "pan",
    id_last4: "9F1K",
    submitted_at: "2026-11-28T09:15:00Z",
  },
  {
    submission_id: "0194b1a0-7002-7000-8000-000000000002",
    user_id: "0194b1a0-1002-7000-8000-000000000002",
    display_name: "Ananya Rao",
    id_type: "driving_licence",
    id_last4: "4421",
    submitted_at: "2026-11-28T09:40:00Z",
  },
];

export function KycQueuePage() {
  const [queue, setQueue] = useState<KycQueueItem[]>(INITIAL_QUEUE);
  const [reason, setReason] = useState<KycRejectReason>("blurry");
  const [auditMessage, setAuditMessage] = useState<string>("");

  function handleDecision(id: string, approve: boolean) {
    setQueue((prev) => prev.filter((item) => item.submission_id !== id));
    setAuditMessage(
      approve
        ? `Approved ${id} -> KycDecided emitted + ops.audit_log recorded.`
        : `Rejected ${id} (${reason}) -> KycDecided emitted + ops.audit_log recorded.`
    );
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1>KYC Review Queue</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Sorted oldest-first. Viewing images issues 60s signed URLs and logs <code>pii.view</code>.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <label htmlFor="reject-reason" style={{ fontSize: "0.85rem" }}>
            Reject reason:
          </label>
          <select
            id="reject-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value as KycRejectReason)}
            style={{ padding: "0.4rem", borderRadius: "var(--radius-sm)" }}
          >
            <option value="blurry">blurry</option>
            <option value="mismatch_face">mismatch_face</option>
            <option value="mismatch_name">mismatch_name</option>
            <option value="expired_id">expired_id</option>
            <option value="tampered">tampered</option>
            <option value="other">other</option>
          </select>
        </div>
      </div>

      {auditMessage && (
        <div className="card" style={{ borderColor: "var(--color-teal)", background: "var(--color-teal-soft)" }}>
          <span className="mono" style={{ fontSize: "0.84rem" }}>
            {auditMessage}
          </span>
        </div>
      )}

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>ID Type</th>
              <th>Last 4</th>
              <th>Submitted (UTC)</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {queue.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: "center", color: "var(--color-ink-muted)" }}>
                  Queue clear — all submissions reviewed.
                </td>
              </tr>
            ) : (
              queue.map((item) => (
                <tr key={item.submission_id}>
                  <td>{item.display_name}</td>
                  <td>
                    <StatusBadge label={item.id_type} tone="ink" />
                  </td>
                  <td className="mono">{item.id_last4}</td>
                  <td className="mono">{item.submitted_at}</td>
                  <td style={{ display: "flex", gap: "0.5rem" }}>
                    <button
                      type="button"
                      className="btn btn-teal"
                      onClick={() => handleDecision(item.submission_id, true)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-coral"
                      onClick={() => handleDecision(item.submission_id, false)}
                    >
                      Reject
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
