import { Fragment, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../auth/AuthContext";
import { canRequestRefund, isOrderStatus, isUuid, ORDER_STATUSES, orderKind, orderTone, paidTotalPaise } from "./payments/logic";
import { RefundForm } from "./payments/RefundForm";
import { label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can see orders.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

const short = (id: string | null) => (id ? `${id.slice(0, 8)}…` : "—");

/** F3.5: every checkout (unlocks and boosts). Filters live in the URL so a link can be shared. */
export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get("status");
  const status = isOrderStatus(rawStatus) ? rawStatus : undefined;
  const userId = params.get("user") ?? "";
  const [userDraft, setUserDraft] = useState(userId);
  const [userError, setUserError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null); // order_id with the form open
  const auth = useAuth();
  const isAdmin = auth.state.status === "authenticated" && auth.state.me.roles.includes("admin");

  const orders = useQuery({
    queryKey: ["admin", "orders", status ?? "all", userId],
    queryFn: () => gigssyWebApi.listOrders({ status, userId: userId || undefined }),
  });

  function setParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  function applyUser(e: FormEvent) {
    e.preventDefault();
    const v = userDraft.trim();
    if (v && !isUuid(v)) {
      setUserError("Paste the full user id (from the user's page).");
      return;
    }
    setUserError(null);
    setParam("user", v || undefined);
  }

  const rows = orders.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Orders</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Every checkout, newest first. An order turns paid only from a signed gateway webhook,
            never from the app.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void orders.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }} role="group" aria-label="Filter by status">
        {[undefined, ...ORDER_STATUSES].map((s) => (
          <button
            key={s ?? "all"}
            type="button"
            className={status === s ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={status === s}
            onClick={() => setParam("status", s)}
          >
            {s ? label(s) : "All"}
          </button>
        ))}
      </div>

      <form onSubmit={applyUser} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <input
          aria-label="User id"
          placeholder="Filter by user id"
          value={userDraft}
          onChange={(e) => setUserDraft(e.target.value)}
          autoComplete="off"
          style={{
            flex: "0 1 24rem",
            padding: "0.6rem",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--color-border)",
          }}
        />
        <button type="submit" className="btn btn-outline">
          Apply
        </button>
        {userId && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setUserDraft("");
              setParam("user", undefined);
            }}
          >
            Clear
          </button>
        )}
        {userError && (
          <span role="alert" style={{ color: "var(--color-coral)" }}>
            {userError}
          </span>
        )}
      </form>

      <div className="card" style={{ overflowX: "auto" }}>
        {orders.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(orders.error)}
          </p>
        ) : orders.isLoading ? (
          <p style={{ margin: 0 }}>Loading orders…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            {status || userId ? "No orders match these filters." : "No orders yet."}
          </p>
        ) : (
          <>
            <p style={{ marginTop: 0, color: "var(--color-ink-muted)" }}>
              {rows.length} shown{rows.length === 200 ? " (newest 200)" : ""} · paid in this list{" "}
              <span className="mono">{formatPaise(paidTotalPaise(rows))}</span>
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>User</th>
                  <th>What</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Paid</th>
                  <th>Gateway order</th>
                  {isAdmin && <th>Refund</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <Fragment key={o.order_id}>
                  <tr>
                    <td>{when(o.created_at)}</td>
                    <td>
                      <Link to={`/admin/users/${o.user_id}`}>{o.user_name ?? short(o.user_id)}</Link>
                    </td>
                    <td>{orderKind(o.kind)}</td>
                    <td className="mono">{formatPaise(o.amount_paise)}</td>
                    <td>
                      <StatusBadge label={label(o.status)} tone={orderTone(o.status)} />
                    </td>
                    <td>{o.paid_at ? when(o.paid_at) : "—"}</td>
                    <td className="mono" title={`order ${o.order_id}`}>
                      {o.gateway} · {o.gateway_order_id ?? "—"}
                    </td>
                    {isAdmin && (
                      <td>
                        {canRequestRefund(o) ? (
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-expanded={refunding === o.order_id}
                            onClick={() => setRefunding(refunding === o.order_id ? null : o.order_id)}
                          >
                            Refund…
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                  {refunding === o.order_id && (
                    <tr>
                      <td colSpan={8}>
                        <RefundForm order={o} onClose={() => setRefunding(null)} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
