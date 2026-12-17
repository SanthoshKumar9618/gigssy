import { isApiError } from "../api/client";
import type { PlanMeta } from "../api/queries";
import type { Schemas } from "../api/types";
import { CheckoutUnavailable } from "../payments/checkout";
import { translate as tr } from "../i18n";
import { formatRupeesFromPaise } from "./format";

/**
 * Worker plan rules for the screens (12 Dec 2026), kept apart so they're unit-tested.
 * The server decides everything (access, price, when paying opens); these only word it.
 */
export type Plan = Schemas["PlanOut"];

/** The plan model is on (no fee per unlock). Old servers send no plan: fee per unlock. */
export const planIsOn = (meta: PlanMeta | null | undefined) => meta?.unlock_model === "plan";

/** "12 Jan 2027", in IST: when access ends or a charge is due. */
export function formatIstDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));
}

/** "₹49 + ₹8.82 GST = ₹57.82 for 30 days". */
export function priceLine(p: Pick<Plan, "base_paise" | "gst_paise" | "total_paise" | "period_days">): string {
  return tr("plan.priceLine", {
    base: formatRupeesFromPaise(p.base_paise),
    gst: formatRupeesFromPaise(p.gst_paise),
    total: formatRupeesFromPaise(p.total_paise),
    days: p.period_days,
  });
}

/** The headline: free until / active until / ended on. */
export function statusLine(p: Pick<Plan, "active" | "in_free_period" | "access_until">): string {
  const date = formatIstDate(p.access_until);
  if (!p.active) return tr("plan.ended", { date });
  return p.in_free_period ? tr("plan.activeFree", { date }) : tr("plan.activePaid", { date });
}

/** What the auto-pay card says for each state. */
export function autopayLine(p: Pick<Plan, "autopay_status" | "autopay_amount_paise" | "autopay_next_charge_at" | "access_until" | "period_days">): string {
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
      return tr("plan.autopayOff", { days: p.period_days, date: formatIstDate(first.toISOString()) });
    }
  }
}

/** What the person sees when a plan action fails. "" = unknown: use the generic message. */
export function planErrorMessage(err: unknown): string {
  if (err instanceof CheckoutUnavailable) return tr("pay.notOn");
  if (isApiError(err, "PAYMENT_UNAVAILABLE")) return tr("pay.busy");
  if (isApiError(err, "RENEW_TOO_EARLY")) return tr("plan.tooEarly");
  if (isApiError(err, "AUTOPAY_ACTIVE")) return tr("plan.autopayAlready");
  if (isApiError(err, "AUTOPAY_UNAVAILABLE")) return tr("plan.autopayUnavailable");
  if (isApiError(err, "AUTOPAY_NOT_SET_UP")) return tr("plan.autopayNotOn");
  if (isApiError(err, "PLAN_OFF")) return tr("plan.off");
  return "";
}

/** The unlock was refused because the plan's (free or paid) days have run out. */
export const needsPlan = (err: unknown) => isApiError(err, "PLAN_REQUIRED");
