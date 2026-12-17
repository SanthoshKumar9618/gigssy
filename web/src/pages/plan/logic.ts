import { formatPaise } from "../../api/client";
import type { PlanSettings, PlanSettingsChange, UnlockModel } from "../../api/types";
import { rupeesToPaise } from "../payments/logic";

/**
 * Worker plan settings form (12 Dec 2026). Kept apart from the page so it's unit-tested.
 * The server checks everything again (plan.py + the DB CHECKs); these only stop an admin
 * sending something it would refuse.
 */
export const BOUNDS = {
  basePaise: [100, 100_000] as const, // ₹1 .. ₹1,000
  gstBps: [0, 2_800] as const, // 0% .. 28%
  periodDays: [7, 366] as const,
  freeDays: [0, 366] as const,
};

export interface PlanForm {
  unlockModel: UnlockModel;
  base: string; // rupees, e.g. "49"
  gstPercent: string; // e.g. "18"
  periodDays: string;
  welcomeDays: string;
  referralDays: string;
  reason: string;
}

export function formFrom(s: PlanSettings): PlanForm {
  return {
    unlockModel: s.unlock_model as UnlockModel,
    base: (s.base_paise / 100).toFixed(s.base_paise % 100 === 0 ? 0 : 2),
    gstPercent: String(s.gst_bps / 100),
    periodDays: String(s.period_days),
    welcomeDays: String(s.welcome_days),
    referralDays: String(s.referral_days),
    reason: "",
  };
}

/** GST added on top, rounded half up to the paisa: the same rule as the server's gst_for. */
export function gstFor(basePaise: number, gstBps: number): number {
  return Math.floor((basePaise * gstBps + 5_000) / 10_000);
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

/** Message for the first problem, or null. */
export function planFormProblem(f: PlanForm): string | null {
  const base = rupeesToPaise(f.base);
  if (base === null || !within(base, BOUNDS.basePaise)) return "The plan price must be between ₹1 and ₹1,000 (before GST).";
  const bps = percentToBps(f.gstPercent);
  if (bps === null || !within(bps, BOUNDS.gstBps)) return "GST must be between 0% and 28%.";
  const period = wholeDays(f.periodDays);
  if (period === null || !within(period, BOUNDS.periodDays)) return "One payment must buy 7 to 366 days.";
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
  const wanted = {
    unlock_model: f.unlockModel,
    base_paise: rupeesToPaise(f.base)!,
    gst_bps: percentToBps(f.gstPercent)!,
    period_days: Number(f.periodDays),
    welcome_days: Number(f.welcomeDays),
    referral_days: Number(f.referralDays),
  };
  const changed = Object.fromEntries(
    Object.entries(wanted).filter(([k, v]) => current[k as keyof typeof wanted] !== v),
  ) as Partial<typeof wanted>;
  if (Object.keys(changed).length === 0) return null;
  return { ...changed, reason: f.reason.trim() };
}

/** "₹49 + ₹8.82 GST (18%) = ₹57.82 for 30 days" — what a worker will be charged. */
export function priceLine(basePaise: number, gstBps: number, periodDays: number): string {
  const gst = gstFor(basePaise, gstBps);
  return `${formatPaise(basePaise)} + ${formatPaise(gst)} GST (${gstBps / 100}%) = ${formatPaise(basePaise + gst)} for ${periodDays} days`;
}

/** The form's price line, or null while price or GST can't be read. */
export function formPriceLine(f: PlanForm): string | null {
  const base = rupeesToPaise(f.base);
  const bps = percentToBps(f.gstPercent);
  const period = wholeDays(f.periodDays);
  if (base === null || bps === null || period === null) return null;
  return priceLine(base, bps, period);
}

export const MODEL_TEXT: Record<UnlockModel, { label: string; what: string }> = {
  plan: {
    label: "Monthly plan",
    what: "Workers pay once a month (after their free days) and unlock every contact for free.",
  },
  per_unlock: {
    label: "Fee per unlock",
    what: "Workers pay the category's unlock price each time (set on the Prices page). No plan is sold.",
  },
};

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
