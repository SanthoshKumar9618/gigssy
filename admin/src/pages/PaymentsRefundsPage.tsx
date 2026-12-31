import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, RotateCcw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { RefundQueueItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { Muted, Section } from "../components/Section";
import { StatusBadge } from "../components/StatusBadge";
import { shortId } from "./kyc/logic";
import { REFUND_TABS, parseRefundTab, refundAskedBy, refundDecidedBy, refundTone } from "./payments/logic";
import { label, when } from "./users/logic";

const PAGE = 100;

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

/** F3.6: the two-person rule. One admin asks (Orders page), a different one decides here. */
export function PaymentsRefundsPage() {
  const { state } = useAuth();
  const myId = state.status === "authenticated" ? state.me.user_id : null;
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = parseRefundTab(params.get("status"));
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const { query: refunds, rows, count } = usePagedList({
    queryKey: ["admin", "refunds", tab],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.listRefunds(tab === "all" ? undefined : tab, limit, offset),
    rowsOf: (page) => page,
    rowId: (r) => r.refund_id,
  });
  const done = useQuery({
    queryKey: ["admin", "refunds", "done-recently"],
    queryFn: () => gigssyWebApi.listRefunds("processed", 5),
    enabled: tab === "requested",
  });

  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      gigssyWebApi.decideRefund(id, approve),
    onSuccess: (res) =>
      setNotice({ tone: "teal", text: `Refund …${shortId(res.refund_id)} is now ${res.status}.` }),
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "refunds"] }),
  });

  const retry = useMutation({
    mutationFn: (id: string) => gigssyWebApi.retryRefund(id),
    onSuccess: (res) =>
      setNotice({ tone: "teal", text: `Refund …${shortId(res.refund_id)} is queued again (${res.status}).` }),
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

  /** The other tabs already say the status in their name. */
  const showStatus = tab === "all" || tab === "failed";
  const busy = decide.isPending || retry.isPending;

  function decision(r: RefundQueueItem) {
    if (r.status === "requested") {
      if (!isAdmin) return <Muted>Waiting for an admin</Muted>;
      if (r.requested_by !== null && r.requested_by === myId) return <Muted>Needs another admin</Muted>;
      return (
        <span style={{ display: "inline-flex", gap: "0.5rem" }}>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => confirmAndDecide(r, false)}>
            Reject
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => confirmAndDecide(r, true)}>
            Approve refund
          </button>
        </span>
      );
    }
    if (r.status === "failed" && isAdmin) {
      return (
        <button
          type="button"
          className="btn btn-outline"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Send the ${formatPaise(r.amount_paise)} refund to the gateway again?`)) retry.mutate(r.refund_id);
          }}
        >
          Retry
        </button>
      );
    }
    return refundDecidedBy(r, myId);
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={RotateCcw} title="Refunds">
          Automatic for a payment taken twice or for the wrong amount. A refund an admin asks for on the Orders page waits here: a different admin
          has to approve it, and no money moves before that.
        </PageTitle>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void queryClient.invalidateQueries({ queryKey: ["admin", "refunds"] })}
          disabled={refunds.isFetching}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={REFUND_TABS}
          value={tab}
          count={count}
          onChange={(next) => setParams(next === "requested" ? {} : { status: next })}
          onShowEveryone={() => undefined}
        />
        {refunds.isError ? (
          <p role="alert" className="panel-line">
            {describeError(refunds.error)}
          </p>
        ) : refunds.isLoading ? (
          <p className="panel-line">Loading refunds…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{REFUND_TABS.find((t) => t.value === tab)!.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Requested</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                  <th>Paid by</th>
                  <th>Order</th>
                  <th>Requested by</th>
                  {showStatus && <th>Status</th>}
                  <th className="num">Decision</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.refund_id}>
                    <td className="mono">{when(r.created_at)}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>
                      {formatPaise(r.amount_paise)}
                    </td>
                    <td>{label(r.reason)}</td>
                    <td className="mono">
                      <Link to={`/admin/users/${r.user_id}`} title={r.user_id}>
                        …{shortId(r.user_id)}
                      </Link>
                    </td>
                    <td className="mono" title={`order ${r.order_id}\npayment ${r.payment_id}`}>
                      …{shortId(r.order_id)}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{refundAskedBy(r, myId)}</td>
                    {showStatus && (
                      <td>
                        <StatusBadge label={r.status} tone={refundTone(r.status)} />
                        {r.last_error && <div className="cell-error">{r.last_error}</div>}
                      </td>
                    )}
                    <td className="num">{decision(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={refunds}>{`Showing the newest ${rows.length}`}</LoadMore>
      </div>

      {tab === "requested" && !!done.data?.length && (
        <Section title="Done recently" aside={<Link to="/admin/payments?status=processed">All done →</Link>}>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Requested</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                  <th>Paid back</th>
                  <th>Decided by</th>
                </tr>
              </thead>
              <tbody>
                {done.data.map((r) => (
                  <tr key={r.refund_id}>
                    <td className="mono">{when(r.created_at)}</td>
                    <td className="num mono">{formatPaise(r.amount_paise)}</td>
                    <td>{label(r.reason)}</td>
                    <td className="mono">{when(r.processed_at)}</td>
                    <td>{refundDecidedBy(r, myId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  );
}
