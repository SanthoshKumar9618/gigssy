import { Fragment, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { RefreshCw, ShoppingBag } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { ExcelLink } from "../components/ExcelLink";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../auth/AuthContext";
import { shortId } from "./kyc/logic";
import { canAskBank, canRequestRefund, checkResult, isOrderStatus, isUuid, ORDER_STATUSES, orderKind, orderMatches, orderTone, paidTotalPaise } from "./payments/logic";
import { RefundForm } from "./payments/RefundForm";
import { label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can see orders.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

const PAGE = 200;
const TABS = (["all", ...ORDER_STATUSES] as const).map((value) => ({ value, label: label(value) }));

/** F3.5: every checkout (unlocks and boosts). Filters live in the URL so a link can be shared. */
export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get("status");
  const status = isOrderStatus(rawStatus) ? rawStatus : undefined;
  const userId = params.get("user") ?? "";
  const [search, setSearch] = useState("");
  const [refunding, setRefunding] = useState<string | null>(null); // order_id with the form open
  const auth = useAuth();
  const isAdmin = auth.state.status === "authenticated" && auth.state.me.roles.includes("admin");

  const { query: orders, rows: all, count } = usePagedList({
    queryKey: ["admin", "orders", status ?? "all", userId],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.listOrders({ status, userId: userId || undefined, limit, offset }),
    rowsOf: (page) => page,
    rowId: (o) => o.order_id,
  });

  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const ask = useMutation({
    mutationFn: (orderId: string) => gigssyWebApi.checkOrder(orderId),
    onSuccess: ({ outcome }) => setNotice(checkResult(outcome)),
    onError: (err) =>
      setNotice({
        tone: "coral",
        text: err instanceof ApiError && [409, 503].includes(err.status) ? `${err.message}.` : describeError(err),
      }),
    onSettled: () => void orders.refetch(),
  });

  function setParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  const rows = all.filter((o) => orderMatches(o, search));

  /** Typing filters the loaded rows. Enter on a full user id asks the server for that person. */
  function submit(e: FormEvent) {
    e.preventDefault();
    const v = search.trim();
    if (!isUuid(v) || all.some((o) => o.order_id === v.toLowerCase())) return;
    setSearch("");
    setParam("user", v);
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ShoppingBag} title="Orders">
          Every checkout, newest first. An order turns paid only from a signed gateway webhook, never from the app. One that is paid but
          not unlocked within 10 minutes shows on Overview.
        </PageTitle>
        {isAdmin && <ExcelLink report="payments" />}
        <button type="button" className="btn btn-outline" onClick={() => void orders.refetch()} disabled={orders.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={TABS}
          value={status ?? "all"}
          count={count}
          onChange={(next) => {
            setRefunding(null);
            setParam("status", next === "all" ? undefined : next);
          }}
          userId={userId || undefined}
          onShowEveryone={() => setParam("user", undefined)}
        />
        <div className="panel-bar">
          <form className="panel-search" onSubmit={submit} role="search" aria-label="Orders">
            <input
              type="search"
              aria-label="Name, user ID or gateway order ID"
              placeholder="Name, user ID or gateway order ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoComplete="off"
            />
          </form>
          {orders.data && (
            <span>
              {rows.length} {rows.length === 1 ? "order" : "orders"} · paid in this list{" "}
              <span className="mono">{formatPaise(paidTotalPaise(rows))}</span>
            </span>
          )}
        </div>

        {orders.isError ? (
          <p role="alert" className="panel-line">
            {describeError(orders.error)}
          </p>
        ) : orders.isLoading ? (
          <p className="panel-line">Loading orders…</p>
        ) : all.length === 0 ? (
          <p className="panel-line">{status || userId ? "No orders match these filters." : "No orders yet."}</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">
            Nothing in this list matches “{search.trim()}”. For all orders of one person, paste their full user ID and press Enter.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>User</th>
                  <th>What</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th>Gateway order</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <Fragment key={o.order_id}>
                    <tr>
                      <td className="mono">{when(o.created_at)}</td>
                      <td>
                        <Link to={`/admin/users/${o.user_id}`} style={{ fontWeight: 600 }} title={o.user_id}>
                          {o.user_name ?? `…${shortId(o.user_id)}`}
                        </Link>
                      </td>
                      <td>{orderKind(o.kind)}</td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {formatPaise(o.amount_paise)}
                      </td>
                      <td>
                        <StatusBadge label={label(o.status)} tone={orderTone(o.status)} />
                        {o.paid_at && <div className="split-row-sub">paid {when(o.paid_at)}</div>}
                      </td>
                      <td className="mono" title={`order ${o.order_id}`}>
                        {o.gateway_order_id ?? "—"}
                        <div className="split-row-sub">{o.gateway}</div>
                      </td>
                      <td className="num">
                        <span style={{ display: "inline-flex", gap: "0.5rem" }}>
                          {o.payment_id && (
                            <Link className="btn btn-outline" to={`/admin/orders/${o.payment_id}/receipt`}>
                              Receipt
                            </Link>
                          )}
                          {isAdmin && canAskBank(o) && (
                            <button
                              type="button"
                              className="btn btn-outline"
                              title="For someone who paid and still waits. Asks the payment company about this order."
                              disabled={ask.isPending}
                              onClick={() => ask.mutate(o.order_id)}
                            >
                              {ask.isPending && ask.variables === o.order_id ? "Asking…" : "Ask the bank now"}
                            </button>
                          )}
                          {isAdmin && canRequestRefund(o) && (
                            <button
                              type="button"
                              className="btn btn-outline"
                              aria-expanded={refunding === o.order_id}
                              onClick={() => setRefunding(refunding === o.order_id ? null : o.order_id)}
                            >
                              Refund…
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                    {isAdmin && refunding === o.order_id && (
                      <tr>
                        <td colSpan={7}>
                          <RefundForm order={o} onClose={() => setRefunding(null)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore query={orders}>{`Showing and searching the newest ${all.length}`}</LoadMore>
      </div>
    </div>
  );
}
