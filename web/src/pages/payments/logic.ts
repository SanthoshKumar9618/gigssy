/** Pure helpers for the staff Orders / Webhooks pages (kept apart so they are unit-tested). */
import type { AdminOrder, WebhookEvent } from "../../api/types";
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

const KIND: Record<string, string> = { unlock: "Contact unlock", boost: "Gig boost" };
export const orderKind = (kind: string) => KIND[kind] ?? kind;

/** A user id filter must be a full UUID; the server would reject anything else with a 422. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s.trim());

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

// ---------------------------------------------------------------- refunds (F3.6)
/** Same set as MANUAL_REASONS on the server. */
export const REFUND_REASONS = [
  { value: "client_cancelled", label: "Client cancelled the gig" },
  { value: "no_show", label: "Client didn't show up" },
  { value: "duplicate", label: "Charged twice" },
  { value: "goodwill", label: "Goodwill" },
  { value: "other", label: "Other (say why in the note)" },
] as const;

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
