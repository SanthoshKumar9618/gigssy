import { useQuery } from "@tanstack/react-query";
import { gigssyWebApi } from "./api/client";

export interface PlanOption {
  code: string;
  days: number;
  pricePaise: number;
}

export interface City {
  code: string;
  name: string;
  state: string;
  lat: number;
  lng: number;
}

export interface PublicMeta {
  /** Open cities, by name. */
  cities: City[];
  categories: Array<{ code: string; name: string }>;
  plans: PlanOption[];
  /** Free days for a new account; null = none, or the API did not say. */
  freeDays: number | null;
  gstIncluded: boolean;
  /** Free days for both people when an invited friend's ID is approved. */
  inviteDays: number | null;
  support: { email: string | null; phone: string | null; replyHours: number | null };
}

type Loose = Record<string, unknown>;

const asObject = (v: unknown): Loose => (typeof v === "object" && v !== null ? (v as Loose) : {});
const asList = (v: unknown): Loose[] => (Array.isArray(v) ? v.map(asObject) : []);
const asText = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const asPositive = (v: unknown): number | null => (typeof v === "number" && v > 0 ? v : null);

/**
 * Picks what the website shows out of `GET /v1/meta` (public_plan() and public_categories() in
 * the backend). The contract types this answer as a free object, so each field is checked here:
 * a missing or odd one is left out, never replaced with a made-up value.
 */
export function readMeta(raw: unknown): PublicMeta {
  const body = asObject(raw);
  const plan = asObject(body.plan);
  const support = asObject(body.support);
  return {
    cities: asList(body.cities).flatMap((c) => {
      const code = asText(c.code);
      const name = asText(c.name);
      const state = asText(c.state);
      const { lat, lng } = c;
      return code && name && state && c.is_live === true && typeof lat === "number" && typeof lng === "number"
        ? [{ code, name, state, lat, lng }]
        : [];
    }),
    categories: asList(body.categories).flatMap((c) => {
      const code = asText(c.code);
      const name = asText(c.name);
      return code && name ? [{ code, name }] : [];
    }),
    plans: asList(plan.options)
      .flatMap((o) => {
        const code = asText(o.code);
        const days = asPositive(o.period_days);
        const pricePaise = asPositive(o.price_paise);
        return code && days && pricePaise ? [{ code, days, pricePaise }] : [];
      })
      .sort((a, b) => a.days - b.days),
    freeDays: asPositive(plan.welcome_days),
    gstIncluded: asPositive(plan.gst_bps) !== null,
    inviteDays: asPositive(plan.referral_days),
    support: {
      email: asText(support.email),
      phone: asText(support.phone),
      replyHours: asPositive(support.reply_hours),
    },
  };
}

/** Every part of the site shares this one request. The console has its own key ("meta"). */
export function usePublicMeta() {
  return useQuery({
    queryKey: ["public-meta"],
    queryFn: async () => readMeta(await gigssyWebApi.getMeta()),
    staleTime: 300_000,
    retry: 1,
    networkMode: "always", // offline = the error with "Try again", not "Loading" for ever
  });
}

/** 30 -> "1 month", 182 -> "6 months", 365 -> "1 year"; anything else stays in days. */
export function planLength(days: number): string {
  const months = Math.round(days / 30.4);
  if (months < 1 || Math.abs(days - months * 30.4) > 2) return `${days} days`;
  if (months % 12 === 0) return months === 12 ? "1 year" : `${months / 12} years`;
  return months === 1 ? "1 month" : `${months} months`;
}
