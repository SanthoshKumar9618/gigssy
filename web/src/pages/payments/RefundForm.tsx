import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../../api/client";
import type { AdminOrder } from "../../api/types";
import { REFUND_REASONS, refundFormProblem, rupeesToPaise } from "./logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can request refunds.";
    if (err.status === 409) return `${err.message}. Refresh the orders list.`;
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/**
 * Step 1 of the two-person rule: this admin REQUESTS; a different admin approves on the
 * Refunds page. Nothing reaches the gateway until then.
 */
export function RefundForm({ order, onClose }: { order: AdminOrder; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(String(order.refundable_paise / 100));
  const [reason, setReason] = useState<string>(REFUND_REASONS[0].value);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: () =>
      gigssyWebApi.requestRefund({
        payment_id: order.payment_id!,
        amount_paise: rupeesToPaise(amount)!,
        reason,
        note: note.trim(),
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "refunds"] });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const p = refundFormProblem({ amount, refundablePaise: order.refundable_paise, note });
    setProblem(p);
    if (!p) submit.mutate();
  }

  if (submit.isSuccess) {
    return (
      <div role="status" style={{ display: "grid", gap: "0.4rem" }}>
        <strong>Refund requested. A second admin must approve it before any money moves.</strong>
        <span>
          <Link to="/admin/payments">Open Refunds</Link> ·{" "}
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
        </span>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} aria-label="Request refund" style={{ display: "grid", gap: "0.75rem", maxWidth: "32rem" }}>
      <strong>
        Refund to {order.user_name ?? "this user"} · up to {formatPaise(order.refundable_paise)}
      </strong>
      <label className="field-label">
        Amount (₹)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      {order.kind === "subscription" && (
        <span style={{ color: "var(--color-ink-muted)" }}>
          A full refund also takes back this plan&apos;s unused days. A part refund leaves all its days.
        </span>
      )}
      <label className="field-label">
        Reason
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          {REFUND_REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        Note for the audit log
        <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {(problem || submit.isError) && (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral-ink)" }}>
          {problem ?? describeError(submit.error)}
        </p>
      )}
      <span style={{ display: "flex", gap: "0.5rem" }}>
        <button type="submit" className="btn btn-primary" disabled={submit.isPending}>
          {submit.isPending ? "Requesting…" : "Request refund"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onClose}>
          Cancel
        </button>
      </span>
    </form>
  );
}
