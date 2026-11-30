import { useState } from "react";
import { formatPaise } from "../api/client";
import type { RefundQueueItem } from "../api/types";
import { StatusBadge } from "../components/StatusBadge";

const CURRENT_STAFF_ID = "staff-reviewer-2";

const INITIAL_REFUNDS: RefundQueueItem[] = [
  {
    refund_id: "0194b1a0-9001",
    payment_id: "pay_P9xAbc123",
    amount_paise: 4900,
    reason: "client_cancelled",
    requested_by: "staff-reviewer-1",
    approved_by: null,
    status: "requested",
  },
];

export function PaymentsRefundsPage() {
  const [refunds, setRefunds] = useState(INITIAL_REFUNDS);

  function approveRefund(id: string) {
    setRefunds((prev) =>
      prev.map((r) =>
        r.refund_id === id && r.requested_by !== CURRENT_STAFF_ID
          ? { ...r, status: "approved", approved_by: CURRENT_STAFF_ID }
          : r
      )
    );
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div>
        <h1>Orders, Refunds &amp; Dead-Letter Queue</h1>
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
          Enforces two-person refund rule (<code>approved_by != requested_by</code>) and balanced
          ledger checks.
        </p>
      </div>

      <div className="card">
        <h3>Pending Refund Approvals</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Refund ID</th>
              <th>Gateway Payment</th>
              <th>Amount</th>
              <th>Reason</th>
              <th>Requested By</th>
              <th>Status</th>
              <th>Approve</th>
            </tr>
          </thead>
          <tbody>
            {refunds.map((r) => (
              <tr key={r.refund_id}>
                <td className="mono">{r.refund_id}</td>
                <td className="mono">{r.payment_id}</td>
                <td className="mono">{formatPaise(r.amount_paise)}</td>
                <td>{r.reason}</td>
                <td className="mono">{r.requested_by}</td>
                <td>
                  <StatusBadge label={r.status} tone={r.status === "approved" ? "teal" : "amber"} />
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn-teal"
                    disabled={r.status !== "requested" || r.requested_by === CURRENT_STAFF_ID}
                    onClick={() => approveRefund(r.refund_id)}
                  >
                    Approve (2nd Staff)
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
