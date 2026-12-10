import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { RefundQueueItem, RefundStatus } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";

const FILTERS: Array<{ value: RefundStatus | "all"; label: string }> = [
  { value: "requested", label: "Waiting for 2nd admin" },
  { value: "approved", label: "Approved, sending" },
  { value: "failed", label: "Failed at gateway" },
  { value: "all", label: "All" },
];

const TONE: Record<RefundStatus, "amber" | "teal" | "coral" | "ink"> = {
  requested: "amber",
  approved: "teal",
  processed: "teal",
  failed: "coral",
  rejected: "ink",
};

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "TWO_PERSON_RULE" || /second admin/i.test(err.message))
      return "You requested this refund, so a different admin has to approve it.";
    if (err.status === 409) return `${err.message}. The list has been refreshed.`;
    if (err.status === 403) return "Only admins can approve or reject refunds.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

const short = (id: string | null) => (id ? `${id.slice(0, 8)}…` : "—");
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function PaymentsRefundsPage() {
  const { state } = useAuth();
  const myId = state.status === "authenticated" ? state.me.user_id : null;
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<RefundStatus | "all">("requested");
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const key = ["admin", "refunds", filter] as const;
  const refunds = useQuery({
    queryKey: key,
    queryFn: () => gigssyWebApi.listRefunds(filter === "all" ? undefined : filter),
  });

  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      gigssyWebApi.decideRefund(id, approve),
    onSuccess: (res) =>
      setNotice({ tone: "teal", text: `Refund ${short(res.refund_id)} is now ${res.status}.` }),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "refunds"] }),
  });

  const retry = useMutation({
    mutationFn: (id: string) => gigssyWebApi.retryRefund(id),
    onSuccess: (res) =>
      setNotice({ tone: "teal", text: `Refund ${short(res.refund_id)} is queued again (${res.status}).` }),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "refunds"] }),
  });

  function confirmAndDecide(r: RefundQueueItem, approve: boolean) {
    const verb = approve ? "Approve" : "Reject";
    const msg = approve
      ? `Approve refunding ${formatPaise(r.amount_paise)}? Money goes back to the customer.`
      : `Reject the ${formatPaise(r.amount_paise)} refund?`;
    if (window.confirm(`${verb}\n\n${msg}`)) decide.mutate({ id: r.refund_id, approve });
  }

  const rows = refunds.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Refunds</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Two-person rule: the admin who requested a refund can't approve it. No money moves
            until a second admin approves. Start a refund from a paid order on the Orders page.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void refunds.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }} role="group" aria-label="Filter refunds">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            className={filter === f.value ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="card" style={{ overflowX: "auto" }}>
        {refunds.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(refunds.error)}
          </p>
        ) : refunds.isLoading ? (
          <p style={{ margin: 0 }}>Loading refunds…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            {filter === "requested"
              ? "No refunds are waiting for approval."
              : filter === "failed"
                ? "No failed refunds."
                : "No refunds yet."}
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Requested</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>Order / payment</th>
                <th>Requested by</th>
                <th>Status</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const mine = r.requested_by !== null && r.requested_by === myId;
                return (
                  <tr key={r.refund_id}>
                    <td>{when(r.created_at)}</td>
                    <td className="mono">{formatPaise(r.amount_paise)}</td>
                    <td>
                      {r.reason.replace(/_/g, " ")}
                      {r.source !== "manual" && (
                        <div style={{ color: "var(--color-ink-muted)", fontSize: "0.8rem" }}>{r.source}</div>
                      )}
                    </td>
                    <td className="mono" title={`order ${r.order_id}\npayment ${r.payment_id}`}>
                      {short(r.order_id)}
                      <br />
                      {short(r.payment_id)}
                    </td>
                    <td className="mono">{mine ? "you" : short(r.requested_by)}</td>
                    <td>
                      <StatusBadge label={r.status} tone={TONE[r.status]} />
                      {r.last_error && (
                        <div style={{ color: "var(--color-coral)", fontSize: "0.8rem" }}>{r.last_error}</div>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {r.status === "requested" && !isAdmin ? (
                        <span style={{ color: "var(--color-ink-muted)" }}>Waiting for an admin</span>
                      ) : r.status === "requested" ? (
                        mine ? (
                          <span style={{ color: "var(--color-ink-muted)" }}>Needs another admin</span>
                        ) : (
                          <span style={{ display: "inline-flex", gap: "0.45rem" }}>
                            <button
                              type="button"
                              className="btn btn-teal"
                              disabled={decide.isPending}
                              onClick={() => confirmAndDecide(r, true)}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={decide.isPending}
                              onClick={() => confirmAndDecide(r, false)}
                            >
                              Reject
                            </button>
                          </span>
                        )
                      ) : r.status === "failed" && isAdmin ? (
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={retry.isPending}
                          onClick={() => {
                            if (window.confirm(`Send the ${formatPaise(r.amount_paise)} refund to the gateway again?`))
                              retry.mutate(r.refund_id);
                          }}
                        >
                          Retry
                        </button>
                      ) : (
                        <span className="mono">{r.approved_by ? `by ${short(r.approved_by)}` : "—"}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
