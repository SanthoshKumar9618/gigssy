import { isApiError } from "../api/client";
import type { Schemas } from "../api/types";
import { CheckoutNotFinished, CheckoutUnavailable } from "../payments/checkout";
import { type StringKey, translate as tr } from "../i18n";
import { formatRupeesFromPaise } from "./format";

/**
 * Worker plan rules for the screens (12 and 24 Dec 2026), kept apart so they're unit-tested.
 * The server decides everything (access, prices, days); these only word it.
 */
export type Plan = Schemas["PlanOut"];
export type PlanOption = Schemas["PlanOptionOut"];
export type PlanCode = PlanOption["code"];

const NAME: Record<PlanCode, StringKey> = { month: "plan.month", half_year: "plan.half_year", year: "plan.year" };
const MONTHS: Record<PlanCode, number> = { month: 1, half_year: 6, year: 12 };

/** "1 month", "6 months", "1 year". */
export const planName = (code: PlanCode): string => tr(NAME[code]);

/** "₹44.08 a month" for a longer plan; null for the 1-month one, where it says nothing new. */
export function perMonth(o: PlanOption): string | null {
  if (MONTHS[o.code] === 1) return null;
  return tr("plan.perMonth", { price: formatRupeesFromPaise(Math.round(o.price_paise / MONTHS[o.code])) });
}

/** Whole percent saved against paying month by month, rounded down so it never promises more. */
export function savedPercent(o: PlanOption, options: PlanOption[]): number {
  const month = options.find((x) => x.code === "month");
  if (!month || o.code === "month") return 0;
  return Math.max(0, Math.floor(100 - (100 * o.price_paise) / (month.price_paise * MONTHS[o.code])));
}

/** "12 Jan 2027", in IST: when access ends or a charge is due. */
export function formatIstDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));
}

/** The headline: free until / active until / ended on. */
export function statusLine(p: Pick<Plan, "active" | "in_free_period" | "access_until">): string {
  const date = formatIstDate(p.access_until);
  if (!p.active) return tr("plan.ended", { date });
  return p.in_free_period ? tr("plan.activeFree", { date }) : tr("plan.activePaid", { date });
}

/** Auto-pay is on, waiting for approval, or failing: there is something to turn off. */
export const autopaySetUp = (p: Pick<Plan, "autopay_status">) => ["active", "pending", "halted"].includes(p.autopay_status);

/** What the auto-pay card says for each state. It renews the 1-month plan. */
export function autopayLine(
  p: Pick<Plan, "autopay_status" | "autopay_amount_paise" | "autopay_next_charge_at" | "access_until" | "options">,
): string {
  switch (p.autopay_status) {
    case "active":
      return tr("plan.autopayOn", {
        price: formatRupeesFromPaise(p.autopay_amount_paise ?? 0),
        date: formatIstDate(p.autopay_next_charge_at ?? p.access_until),
      });
    case "pending":
      return tr("plan.autopayPending");
    case "halted":
      return tr("plan.autopayHalted");
    default: {
      // The first charge is when the current (free or paid) days end, never before.
      const first = new Date(Math.max(new Date(p.access_until).getTime(), Date.now()));
      const days = p.options.find((o) => o.code === "month")?.period_days ?? 30;
      return tr("plan.autopayOff", { days, date: formatIstDate(first.toISOString()) });
    }
  }
}

/** What the person sees when a plan action fails. "" = unknown: use the generic message. */
export function planErrorMessage(err: unknown): string {
  if (err instanceof CheckoutUnavailable) return tr("pay.notOn");
  if (err instanceof CheckoutNotFinished) return tr("pay.notFinished");
  if (isApiError(err, "PAYMENT_UNAVAILABLE")) return tr("pay.busy");
  if (isApiError(err, "PLAN_CHANGED")) return tr("plan.changed");
  if (isApiError(err, "AUTOPAY_ACTIVE")) return tr("plan.autopayAlready");
  if (isApiError(err, "AUTOPAY_UNAVAILABLE")) return tr("plan.autopayUnavailable");
  if (isApiError(err, "AUTOPAY_NOT_SET_UP")) return tr("plan.autopayNotOn");
  return "";
}
