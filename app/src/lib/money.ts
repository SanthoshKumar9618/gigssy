import type { components } from "../api/schema";
import { type StringKey, translate } from "../i18n";
import { formatDay, formatRupeesFromPaise, formatUtcToIst } from "./format";
import { istDateKey } from "./time";

export type Earnings = components["schemas"]["EarningsOut"];
export type EarnedGig = components["schemas"]["EarnedGigOut"];
export type MyMoney = components["schemas"]["MyMoneyOut"];
export type MoneyLine = components["schemas"]["MoneyLineOut"];
export type MyPayment = components["schemas"]["MyPaymentOut"];

/** The month it is in India: "2026-12". */
export const thisMonth = (now: Date = new Date()): string => istDateKey(0, now).slice(0, 7);

/** "2026-12" and 1 -> "2027-01". */
export function shiftMonth(month: string, by: 1 | -1): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);
}

/** "2026-12" -> "December 2026". */
export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01T00:00:00Z`));
}

/** The day in India: "23 Dec 2026". */
export const dayOf = (isoUtc: string): string => formatDay(istDateKey(0, new Date(isoUtc))) ?? "";

const KIND: Record<string, StringKey> = { unlock: "money.unlock", boost: "money.boost", subscription: "money.subscription" };
export const kindName = (kind: string): string => translate(KIND[kind] ?? "money.payment");

const REASON: Record<string, StringKey> = {
  client_cancelled: "money.reason.client_cancelled",
  no_show: "money.reason.no_show",
  duplicate: "money.reason.duplicate",
};
export const refundReason = (reason: string | null): string => translate(REASON[reason ?? ""] ?? "money.reason.other");

const STATE: Record<MoneyLine["status"], StringKey> = {
  paid: "money.statePaid",
  on_the_way: "money.stateOnTheWay",
  delayed: "money.stateDelayed",
  refunded: "money.stateRefunded",
};
export const stateName = (status: MoneyLine["status"]): string => translate(STATE[status]);

/** "Unlock fee · Stage crew", "Refund: Unlock fee · Stage crew". */
export function lineTitle(line: Pick<MoneyLine, "kind" | "gig_title" | "refund_id">): string {
  const what = line.gig_title ? `${kindName(line.kind)} · ${line.gig_title}` : kindName(line.kind);
  return line.refund_id ? translate("money.refundOf", { what }) : what;
}

/** Money out has a minus, money back a plus. */
export const signed = (line: Pick<MoneyLine, "refund_id" | "amount_paise">): string =>
  `${line.refund_id ? "+" : "−"}${formatRupeesFromPaise(line.amount_paise)}`;

/** One month as plain text for the share sheet: both lists with their totals. */
export function statementText(earned: Earnings, paid: MyMoney): string {
  const sum = (key: StringKey, paise: number) => `${translate(key)}: ${formatRupeesFromPaise(paise)}`;
  return [
    translate("money.statement", { month: monthLabel(earned.month) }),
    "",
    `${translate("money.earnings")}: ${formatRupeesFromPaise(earned.earned_paise)}`,
    ...earned.items.map((g) =>
      [
        dayOf(g.completed_at),
        g.title,
        g.client_name,
        formatRupeesFromPaise(g.pay_paise),
        translate(g.received_at ? "money.stateReceived" : "money.stateToCollect"),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    sum("money.stateReceived", earned.received_paise),
    sum("money.stateToCollect", earned.to_collect_paise),
    "",
    translate("money.fees"),
    ...paid.items.map((l) => [dayOf(l.at), lineTitle(l), signed(l), stateName(l.status)].join(" · ")),
    sum("money.feesPaid", paid.fees_paise),
    "",
    translate("money.notInvoice"),
  ].join("\n");
}

/** The rows of a payment's page; the receipt has the same ones. */
export function paymentRows(p: MyPayment): { label: string; value: string }[] {
  const rows: [StringKey, string | null][] = [
    ["money.gig", p.gig_title],
    ["money.amountPaid", formatRupeesFromPaise(p.amount_paise)],
    ["money.gst", p.tax_paise ? formatRupeesFromPaise(p.tax_paise) : null],
    ["money.gstin", p.tax_paise ? p.gstin : null],
    ["money.paidOn", formatUtcToIst(p.paid_at)],
    ...p.refunds.flatMap((r): [StringKey, string | null][] => [
      ["money.why", refundReason(r.reason)],
      r.refunded_at ? ["money.refundedOn", formatUtcToIst(r.refunded_at)] : ["money.refundDecided", formatUtcToIst(r.decided_at)],
      ["money.reaches", r.status === "delayed" ? null : translate("money.reachesIn")],
    ]),
    ["money.reference", p.reference],
  ];
  return rows.flatMap(([key, value]) => (value ? [{ label: translate(key), value }] : []));
}

/** What the top of the page says: the refund if there is one, else the payment. */
export function paymentHeadline(p: MyPayment): { amount: string; title: string; status: MoneyLine["status"] } {
  const what = kindName(p.kind);
  if (p.refunds.length === 0) return { amount: `−${formatRupeesFromPaise(p.amount_paise)}`, title: what, status: "paid" };
  const back = p.refunds.reduce((n, r) => n + r.amount_paise, 0);
  const status = (["delayed", "on_the_way"] as const).find((s) => p.refunds.some((r) => r.status === s)) ?? "refunded";
  return {
    amount: `+${formatRupeesFromPaise(back)}`,
    title: translate(back < p.amount_paise ? "money.partRefund" : "money.refundOf", { what }),
    status,
  };
}

export function receiptText(p: MyPayment): string {
  const head = paymentHeadline(p);
  return [
    `Gigssy · ${head.title} · ${head.amount} · ${stateName(head.status)}`,
    ...paymentRows(p).map((r) => `${r.label}: ${r.value}`),
    "",
    translate("money.notInvoice"),
  ].join("\n");
}
