import { isApiError } from "../api/client";
import type { Schemas } from "../api/types";
import { CheckoutNotFinished, CheckoutUnavailable } from "../payments/checkout";
import { formatRupeesFromPaise } from "./format";
import { type StringKey, translate as tr } from "../i18n";

/**
 * Boost screen rules (F5.1, BR-18), kept apart from the screen so they're unit-tested.
 * The server decides what can be bought (GET /v1/jobs/{id}/boost-options); this only words it.
 */
export type BoostOption = Schemas["BoostOptionOut"];
export type BoostTier = "urgent" | "wide";

/** Getters, so each read is in the app's current language. */
function copy(title: StringKey, what: StringKey, badge: StringKey) {
  return {
    get title() {
      return tr(title);
    },
    get what() {
      return tr(what);
    },
    get badge() {
      return tr(badge);
    },
  };
}

export const TIER_COPY: Record<BoostTier, { readonly title: string; readonly what: string; readonly badge: string }> = {
  urgent: copy("boost.urgentTitle", "boost.urgentWhat", "boost.urgentBadge"),
  wide: copy("boost.wideTitle", "boost.wideWhat", "boost.wideTitle"),
};

const WHY_NOT: Record<string, StringKey> = {
  not_open: "boost.notOpen",
  starts_too_late: "boost.tooLate",
  too_short: "boost.tooShort",
  no_price: "boost.noPrice",
  invite_only: "boost.inviteOnly",
  hidden: "boost.hidden",
};

/** "18:30" today, or "10 Dec, 18:30" (IST): when a running boost ends. */
export function formatUntil(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const time = d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
  if (day(d) === day(now)) return time;
  const date = d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  return `${date}, ${time}`;
}

export type OptionView =
  | { kind: "buy"; price: string; button: string }
  | { kind: "resume"; price: string; button: string; note: string }
  | { kind: "active"; note: string }
  | { kind: "blocked"; note: string };

/** What one tier's card shows. */
export function optionView(o: BoostOption, now = new Date()): OptionView {
  const price = o.price_paise != null ? formatRupeesFromPaise(o.price_paise) : "";
  if (o.reason === "active" && o.active_until) return { kind: "active", note: tr("boost.runningUntil", { until: formatUntil(o.active_until, now) }) };
  if (o.reason === "pending" && o.available && price) {
    return {
      kind: "resume",
      price,
      button: tr("boost.finishPaying", { price }),
      note: tr("boost.resumeNote"),
    };
  }
  if (o.available && price) return { kind: "buy", price, button: tr("boost.buyFor", { price }) };
  const why = WHY_NOT[o.reason ?? ""];
  return { kind: "blocked", note: tr(why ?? "boost.unavailable") };
}

/** Active boosts, for the small badge on the owner's gig page. */
export function activeBoosts(options: BoostOption[] | undefined): { tier: BoostTier; until: string }[] {
  return (options ?? [])
    .filter((o) => o.reason === "active" && o.active_until)
    .map((o) => ({ tier: o.tier as BoostTier, until: o.active_until! }));
}

/**
 * What the person sees when buying fails. Null = it already worked (already boosted);
 * "" = not a known case: the screen falls back to the generic friendlyMessage.
 */
export function boostErrorMessage(err: unknown): string | null {
  if (err instanceof CheckoutUnavailable) {
    return tr("pay.notOn");
  }
  if (err instanceof CheckoutNotFinished) return tr("pay.notFinished");
  if (isApiError(err, "ALREADY_BOOSTED")) return null;
  if (isApiError(err, "BOOST_NOT_ALLOWED")) return tr("boost.notAllowed");
  if (isApiError(err, "PAYMENT_UNAVAILABLE")) return tr("pay.busy");
  if (isApiError(err, "PRICE_NOT_SET")) return tr("boost.noPriceCharged");
  return "";
}
