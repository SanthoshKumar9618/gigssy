import { formatPaise } from "../../api/client";
import type { PlanSettings, PlanSettingsChange } from "../../api/types";
import { rupeesToPaise } from "../payments/logic";

/**
 * Worker plan settings form (12 and 24 Dec 2026). Kept apart from the page so it's unit-tested.
 * The server checks everything again (plan.py + the DB CHECKs); these only stop an admin
 * sending something it would refuse.
 */
export const BOUNDS = {
  pricePaise: [100, 1_000_000] as const, // ₹1 .. ₹10,000
  gstBps: [0, 2_800] as const, // 0% .. 28%
  freeDays: [0, 366] as const,
};

export type PlanCode = PlanSettings["options"][number]["code"];
export const PLAN_NAME: Record<PlanCode, string> = { month: "1 month", half_year: "6 months", year: "1 year" };
const CODES = Object.keys(PLAN_NAME) as PlanCode[];

/** What Cashfree takes from a UPI or card payment (their standard rate, Dec 2026). An estimate. */
export const CASHFREE_FEE_BPS = 195;

export interface PlanForm extends Record<PlanCode, string> {
  gstPercent: string; // e.g. "18"
  gstin: string; // "" = none
  welcomeDays: string;
  referralDays: string;
  reason: string;
}

export function formFrom(s: PlanSettings): PlanForm {
  const rupees = (code: PlanCode): string => {
    const paise = s.options.find((o) => o.code === code)?.price_paise ?? 0;
    return (paise / 100).toFixed(paise % 100 === 0 ? 0 : 2);
  };
  return {
    month: rupees("month"),
    half_year: rupees("half_year"),
    year: rupees("year"),
    gstPercent: String(s.gst_bps / 100),
    gstin: s.gstin ?? "",
    welcomeDays: String(s.welcome_days),
    referralDays: String(s.referral_days),
    reason: "",
  };
}

/** The GST inside a price, rounded half up to the paisa: the same rule as the server's gst_inside. */
export function gstInside(pricePaise: number, gstBps: number): number {
  const all = 10_000 + gstBps;
  return Math.floor((2 * pricePaise * gstBps + all) / (2 * all));
}

/** What is left of one payment after its GST and Cashfree's fee. */
export function youKeep(pricePaise: number, gstBps: number): number {
  return pricePaise - gstInside(pricePaise, gstBps) - Math.round((pricePaise * CASHFREE_FEE_BPS) / 10_000);
}

/** A plan's price for 30 days, in whole rupees, and how much cheaper that is than the 1-month plan. */
export function perMonth(
  option: PlanSettings["options"][number],
  options: PlanSettings["options"],
): { monthly: number; saves: number } {
  const of30 = (o: typeof option) => (o.price_paise * 30) / o.period_days;
  const month = options.find((o) => o.code === "month");
  return {
    monthly: Math.round(of30(option) / 100) * 100,
    saves: month ? Math.max(0, Math.round(100 * (1 - of30(option) / of30(month)))) : 0,
  };
}

/** "18" -> 1800, "12.5" -> 1250; null if not a percentage with at most 2 decimals. */
export function percentToBps(input: string): number | null {
  const t = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
}

function wholeDays(input: string): number | null {
  const t = input.trim();
  return /^\d{1,3}$/.test(t) ? Number(t) : null;
}

const within = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const tidyGstin = (v: string) => v.trim().toUpperCase();

/** Message for the first problem, or null. */
export function planFormProblem(f: PlanForm): string | null {
  for (const code of CODES) {
    const paise = rupeesToPaise(f[code]);
    if (paise === null || !within(paise, BOUNDS.pricePaise)) return `${PLAN_NAME[code]}: a price between ₹1 and ₹10,000.`;
  }
  const bps = percentToBps(f.gstPercent);
  if (bps === null || !within(bps, BOUNDS.gstBps)) return "GST must be between 0% and 28%.";
  if (f.gstin.trim() && !GSTIN.test(tidyGstin(f.gstin))) return "That isn't a GST number. It has 15 characters, like 29ABCDE1234F1Z5.";
  const welcome = wholeDays(f.welcomeDays);
  if (welcome === null || !within(welcome, BOUNDS.freeDays)) return "Free days for a new account: 0 to 366.";
  const referral = wholeDays(f.referralDays);
  if (referral === null || !within(referral, BOUNDS.freeDays)) return "Free days per referral: 0 to 366.";
  const r = f.reason.trim().length;
  if (r < 5 || r > 300) return "Write why (5 to 300 characters). It goes in the audit log.";
  return null;
}

/** Only the fields that changed, plus the reason; null while the form has a problem or nothing changed. */
export function planChange(f: PlanForm, current: PlanSettings): PlanSettingsChange | null {
  if (planFormProblem(f)) return null;
  const now = (code: PlanCode) => current.options.find((o) => o.code === code)?.price_paise;
  const pairs: [keyof PlanSettingsChange, number | string, number | string | undefined][] = [
    ["month_paise", rupeesToPaise(f.month)!, now("month")],
    ["half_year_paise", rupeesToPaise(f.half_year)!, now("half_year")],
    ["year_paise", rupeesToPaise(f.year)!, now("year")],
    ["gst_bps", percentToBps(f.gstPercent)!, current.gst_bps],
    ["gstin", tidyGstin(f.gstin), current.gstin ?? ""], // "" removes it
    ["welcome_days", Number(f.welcomeDays), current.welcome_days],
    ["referral_days", Number(f.referralDays), current.referral_days],
  ];
  const changed = pairs.filter(([, wanted, was]) => wanted !== was).map(([key, wanted]) => [key, wanted]);
  if (changed.length === 0) return null;
  return { ...Object.fromEntries(changed), reason: f.reason.trim() };
}

/** "₹59 for 1 month, ₹299 for 6 months, ₹529 for 1 year". */
export const pricesLine = (s: PlanSettings): string =>
  s.options.map((o) => `${formatPaise(o.price_paise)} for ${PLAN_NAME[o.code]}`).join(", ");

export function grantProblem(days: string, reason: string): string | null {
  const d = wholeDays(days);
  if (d === null || d < 1 || d > 90) return "Give 1 to 90 days.";
  const r = reason.trim().length;
  if (r < 5 || r > 300) return "Write why (5 to 300 characters). It goes in the audit log.";
  return null;
}

export const SOURCE_LABEL: Record<string, string> = {
  welcome: "Free month (new account)",
  referral: "Referral reward",
  purchase: "Paid (one-off)",
  autopay: "Paid (auto-pay)",
  admin: "Given by an admin",
};
