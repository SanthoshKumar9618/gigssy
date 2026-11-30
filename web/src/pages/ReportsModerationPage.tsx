import { useState } from "react";
import type { SafetyReportItem } from "../api/types";
import { StatusBadge } from "../components/StatusBadge";

const INITIAL_REPORTS: SafetyReportItem[] = [
  {
    report_id: "0194b1a0-8001",
    reported_user_id: "0194b1a0-2002",
    reason: "fee_bypass",
    details: "Asked freelancer to share phone number before paying unlock",
    reports_in_24h: 3,
    status: "open",
  },
];

export function ReportsModerationPage() {
  const [reports, setReports] = useState(INITIAL_REPORTS);

  function updateStatus(id: string, status: "actioned" | "dismissed") {
    setReports((prev) => prev.map((r) => (r.report_id === id ? { ...r, status } : r)));
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div>
        <h1>Safety Reports &amp; Moderation</h1>
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
          BR-20: Accounts reaching 3 reports in 24h are auto-hidden pending staff review.
        </p>
      </div>

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Target User</th>
              <th>Reason</th>
              <th>Details</th>
              <th>24h Count</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.report_id}>
                <td className="mono">{r.reported_user_id}</td>
                <td>
                  <StatusBadge label={r.reason} tone="amber" />
                </td>
                <td>{r.details}</td>
                <td className="mono">{r.reports_in_24h}</td>
                <td>
                  <StatusBadge
                    label={r.status}
                    tone={r.status === "open" ? "coral" : r.status === "actioned" ? "teal" : "ink"}
                  />
                </td>
                <td style={{ display: "flex", gap: "0.45rem" }}>
                  <button
                    type="button"
                    className="btn btn-coral"
                    disabled={r.status !== "open"}
                    onClick={() => updateStatus(r.report_id, "actioned")}
                  >
                    Suspend
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={r.status !== "open"}
                    onClick={() => updateStatus(r.report_id, "dismissed")}
                  >
                    Dismiss
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
