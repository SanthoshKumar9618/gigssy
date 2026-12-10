import { formatPaise } from "../../api/client";
import type { PriceItem, PriceKind } from "../../api/types";
import { rupeesToPaise } from "../payments/logic";

/**
 * F5.2 price page rules, kept apart from the page so they're unit-tested. The server checks
 * everything again (pricing.py); these only stop an admin sending something it will refuse.
 */
export const PRICE_KINDS: { value: PriceKind; label: string; what: string }[] = [
  { value: "unlock", label: "Contact unlock", what: "A worker pays this to see the address and chat after being accepted." },
  { value: "boost_urgent", label: "URGENT boost", what: "A client pays this to tag a gig URGENT (gigs starting within 24 hours)." },
  { value: "boost_wide", label: "Wider reach boost", what: "A client pays this to alert workers 5 km further away for 24 hours." },
];

export const kindLabel = (k: string) => PRICE_KINDS.find((x) => x.value === k)?.label ?? k;

export const MIN_PAISE = 100; // ₹1
export const MAX_PAISE = 100_000; // ₹1,000
export const MAX_DAYS_AHEAD = 90;

export interface PriceRow {
  category: string;
  name: string;
  item: PriceItem | null;
}

/**
 * One row per known category for this kind, so a category with no price yet still shows
 * ("not priced") instead of silently missing. Categories come from /v1/meta; a priced code
 * that meta doesn't list is kept too.
 */
export function rowsFor(kind: PriceKind, prices: PriceItem[], categories: { code: string; name: string }[]): PriceRow[] {
  const mine = prices.filter((p) => p.kind === kind);
  const names = new Map(categories.map((c) => [c.code, c.name]));
  const codes = [...new Set([...categories.map((c) => c.code), ...mine.map((p) => p.category)])];
  return codes
    .map((code) => ({ category: code, name: names.get(code) ?? code, item: mine.find((p) => p.category === code) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface PriceForm {
  kind: PriceKind;
  /** "" = every category */
  category: string;
  amount: string;
  /** "now" or "later" */
  when: "now" | "later";
  /** datetime-local value, the admin's local time */
  startsAt: string;
  reason: string;
}

/** Mirrors the server: ₹1-₹1,000, not in the past, at most 90 days ahead, reason 5-300. */
export function priceFormProblem(f: PriceForm, now = new Date()): string | null {
  const paise = rupeesToPaise(f.amount);
  if (paise === null) return "Enter the price in rupees, e.g. 39 or 19.50.";
  if (paise < MIN_PAISE || paise > MAX_PAISE) return "The price must be between ₹1 and ₹1,000.";
  if (f.when === "later") {
    const at = new Date(f.startsAt);
    if (!f.startsAt || Number.isNaN(at.getTime())) return "Pick when the new price starts.";
    if (at.getTime() <= now.getTime()) return "A scheduled start must be in the future. Choose “Now” instead.";
    if (at.getTime() - now.getTime() > MAX_DAYS_AHEAD * 86_400_000) return "Schedule at most 90 days ahead.";
  }
  const r = f.reason.trim().length;
  if (r < 5 || r > 300) return "Write why (5 to 300 characters). It goes in the audit log.";
  return null;
}

/** The request body, or null while the form has a problem. */
export function priceRequest(f: PriceForm, now = new Date()) {
  if (priceFormProblem(f, now)) return null;
  return {
    kind: f.kind,
    amount_paise: rupeesToPaise(f.amount)!,
    ...(f.category ? { category_code: f.category } : {}),
    ...(f.when === "later" ? { starts_at: new Date(f.startsAt).toISOString() } : {}),
    reason: f.reason.trim(),
  };
}

/** The plain sentence shown before saving, so the admin sees exactly what will happen. */
export function priceSummary(f: PriceForm, categoryName: (code: string) => string): string {
  const paise = rupeesToPaise(f.amount);
  const price = paise === null ? "?" : formatPaise(paise);
  const where = f.category ? categoryName(f.category) : "every category";
  const start = f.when === "later" && f.startsAt ? `from ${new Date(f.startsAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : "starting now";
  return `${kindLabel(f.kind)} for ${where} becomes ${price}, ${start}. Orders already made keep the price they were charged.`;
}

/** After saving. */
export function changedMessage(r: { kind: string; categories: string[]; amount_paise: number; starts_at: string }, now = new Date()): string {
  const n = r.categories.length;
  const which = n === 1 ? "1 category" : `${n} categories`;
  const started = new Date(r.starts_at).getTime() <= now.getTime() + 60_000;
  return started
    ? `${kindLabel(r.kind)} is now ${formatPaise(r.amount_paise)} in ${which}.`
    : `${kindLabel(r.kind)} will be ${formatPaise(r.amount_paise)} in ${which} from ${new Date(r.starts_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.`;
}
