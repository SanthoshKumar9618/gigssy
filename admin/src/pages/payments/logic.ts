/** Pure helpers for the staff Orders / Webhooks pages (kept apart so they are unit-tested). */
import { formatPaise } from "../../api/client";
import type { AdminOrder, PaymentReceipt, RefundQueueItem, RefundStatus, WebhookEvent } from "../../api/types";
import type { Tone } from "../users/logic";

/** Same list as the CHECK constraint on payments.orders.status. */
export const ORDER_STATUSES = ["created", "paid", "failed", "expired", "refunded", "partially_refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export function isOrderStatus(s: string | null | undefined): s is OrderStatus {
  return !!s && (ORDER_STATUSES as readonly string[]).includes(s);
}

export function orderTone(status: string): Tone {
  if (status === "paid") return "teal";
  if (status === "created") return "amber"; // checkout opened, no webhook yet
  if (status === "failed") return "coral";
  return "ink"; // expired, refunded, partially_refunded
}

const KIND: Record<string, string> = { unlock: "Contact unlock", boost: "Gig boost", subscription: "Worker plan" };
export const orderKind = (kind: string) => KIND[kind] ?? kind;

/** A user id filter must be a full UUID; the server would reject anything else with a 422. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s.trim());

/** The search box on Orders: any part of the person's name, or of an order's or gateway's id. */
export function orderMatches(
  o: Pick<AdminOrder, "user_name" | "user_id" | "order_id" | "gateway_order_id">,
  search: string
): boolean {
  const wanted = search.trim().toLowerCase();
  return [o.user_name, o.user_id, o.order_id, o.gateway_order_id].some((v) => (v ?? "").toLowerCase().includes(wanted));
}

/** Paid money in this list (what a refund could be taken from). A free referral unlock
 * (gateway "credit", F5.5) is "paid" with the unlock's price but no money moved: left out. */
export function paidTotalPaise(orders: Pick<AdminOrder, "status" | "amount_paise" | "gateway">[]): number {
  return orders
    .filter((o) => o.status === "paid" && o.gateway !== "credit")
    .reduce((sum, o) => sum + o.amount_paise, 0);
}

/**
 * Why a webhook needs a look, or null when it was handled cleanly. A bad signature is the
 * worst case: the body was ignored (it may be forged), so the order did not change.
 */
export function webhookProblem(w: Pick<WebhookEvent, "signature_ok" | "error" | "processed_at">): string | null {
  if (!w.signature_ok) return "Bad signature: ignored";
  if (w.error) return w.error;
  if (!w.processed_at) return "Not processed yet";
  return null;
}

export function webhookTone(w: Pick<WebhookEvent, "signature_ok" | "error" | "processed_at">): Tone {
  if (!w.signature_ok || w.error) return "coral";
  return w.processed_at ? "teal" : "amber";
}

/** The search box on the webhook log: any part of the event's name or id. */
export function webhookMatches(w: Pick<WebhookEvent, "event_id" | "event_type">, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  return w.event_id.toLowerCase().includes(wanted) || w.event_type.toLowerCase().includes(wanted);
}

// ---------------------------------------------------------------- refunds (F3.6)
/** Same set as MANUAL_REASONS on the server. */
export const REFUND_REASONS = [
  { value: "client_cancelled", label: "Client cancelled the gig" },
  { value: "no_show", label: "Client didn't show up" },
  { value: "duplicate", label: "Charged twice" },
  { value: "goodwill", label: "Goodwill" },
  { value: "other", label: "Other (say why in the note)" },
] as const;

export type RefundTab = RefundStatus | "all";
export const REFUND_TABS: Array<{ value: RefundTab; label: string; empty: string }> = [
  { value: "requested", label: "Waiting", empty: "No refunds are waiting for approval." },
  { value: "approved", label: "Approved, sending", empty: "No refund is on its way to the gateway." },
  { value: "processed", label: "Done", empty: "No refund has been paid back yet." },
  { value: "failed", label: "Failed", empty: "No failed refunds." },
  { value: "rejected", label: "Rejected", empty: "No refund has been rejected." },
  { value: "all", label: "All", empty: "No refunds yet." },
];

export function parseRefundTab(raw: string | null): RefundTab {
  return REFUND_TABS.find((t) => t.value === raw)?.value ?? "requested";
}

export function refundTone(status: RefundStatus): Tone {
  if (status === "requested") return "amber";
  if (status === "failed") return "coral";
  return status === "rejected" ? "ink" : "teal"; // approved, processed
}

/** Who asked for it: the API sends staff ids, not names. Nobody did when the system started it. */
export function refundAskedBy(r: Pick<RefundQueueItem, "source" | "requested_by">, myId: string | null): string {
  if (!r.requested_by) return r.source === "system" ? "automatic" : "—";
  return staffRef(r.requested_by, myId);
}

export function refundDecidedBy(r: Pick<RefundQueueItem, "source" | "approved_by">, myId: string | null): string {
  if (!r.approved_by) return r.source === "system" ? "automatic" : "—";
  return staffRef(r.approved_by, myId);
}

const staffRef = (id: string, myId: string | null) => (id === myId ? "you" : `admin …${id.slice(-8)}`);

/** A8: not paid as far as we know. Expired ones too: the automatic check stops after 24 hours. */
export function canAskBank(o: Pick<AdminOrder, "status" | "gateway_order_id">): boolean {
  return (o.status === "created" || o.status === "expired") && !!o.gateway_order_id;
}

/** What the payment company said, in words. */
export function checkResult(outcome: string): { tone: "teal" | "coral"; text: string } {
  switch (outcome) {
    case "not_paid":
      return { tone: "coral", text: "Not paid: the payment company has no payment for this order. If money left their bank, the bank normally returns it. Ask again later to be sure." };
    case "unlocked":
    case "boosted":
    case "plan_paid":
      return { tone: "teal", text: "Paid. What they bought is open now." };
    case "duplicate":
      return { tone: "teal", text: "Paid, and it was already counted." };
    default:
      return { tone: "coral", text: `The payment was found but could not be used (${outcome.replaceAll("_", " ")}). A full refund is on its way; see Refunds.` };
  }
}

/** A paid order with money left on its captured payment can get a (partial) refund. */
export function canRequestRefund(o: Pick<AdminOrder, "status" | "payment_id" | "refundable_paise">): boolean {
  return (o.status === "paid" || o.status === "partially_refunded") && !!o.payment_id && o.refundable_paise > 0;
}

/** "39" or "39.50" (rupees) -> paise; null when it isn't a plain amount with at most 2 decimals. */
export function rupeesToPaise(input: string): number | null {
  const t = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [r, p = ""] = t.split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
}

/** Mirrors the server: amount 1 paisa .. refundable, note 5..300. Message or null. */
export function refundFormProblem(f: { amount: string; refundablePaise: number; note: string }): string | null {
  const paise = rupeesToPaise(f.amount);
  if (paise === null || paise <= 0) return "Enter the amount in rupees, e.g. 39 or 19.50.";
  if (paise > f.refundablePaise) return "That is more than is left to refund on this payment.";
  const n = f.note.trim().length;
  if (n < 5) return "Write a note of at least 5 characters: it goes in the audit log.";
  if (n > 300) return "Keep the note under 300 characters.";
  return null;
}

// ---------------------------------------------------------------- dead letters (F3.6)
/** "relay:application.accepted" -> "application.accepted". */
export const deadLetterEvent = (handler: string) => handler.replace(/^relay:/, "");

export type DeadLetterTab = "open" | "retried" | "all";
export const DEAD_LETTER_TABS: Array<{ value: DeadLetterTab; label: string; empty: string }> = [
  { value: "open", label: "Open", empty: "Nothing is parked. Every event was handled." },
  { value: "retried", label: "Retried", empty: "No parked event has been retried yet." },
  { value: "all", label: "All", empty: "No dead letters yet." },
];

export function parseDeadLetterTab(raw: string | null): DeadLetterTab {
  return DEAD_LETTER_TABS.find((t) => t.value === raw)?.value ?? "open";
}

// ---------------------------------------------------------------- receipt
/** One word for the top of a receipt. Part of the money back is still a paid order. */
export function receiptState(r: Pick<PaymentReceipt, "refunds" | "amount_paise">): string {
  if (r.refunds.length === 0) return "Paid";
  if (r.refunds.some((x) => x.status !== "refunded")) return "Refund on the way";
  return r.refunds.reduce((sum, x) => sum + x.amount_paise, 0) < r.amount_paise ? "Partly refunded" : "Refunded";
}

/** In India's time whatever the computer's clock says: this is a paper people keep. */
const IST = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const at = (iso: string) => IST.format(new Date(iso));

export function receiptRows(r: PaymentReceipt): { label: string; value: string }[] {
  const rows: [string, string | null][] = [
    ["Paid by", r.user_name ?? "Deleted account"],
    ["Amount", formatPaise(r.amount_paise)],
    ["GST in it", r.tax_paise ? formatPaise(r.tax_paise) : null],
    ["Gigssy's GST number", r.tax_paise ? r.gstin : null],
    ["Paid on", at(r.paid_at)],
    ...r.refunds.map((x): [string, string] => [
      x.refunded_at ? "Refunded" : "Refund decided",
      `${formatPaise(x.amount_paise)} · ${at(x.refunded_at ?? x.decided_at)}`,
    ]),
    ["Reference", r.reference],
  ];
  return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
