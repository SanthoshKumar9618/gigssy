import { isDay } from "./reminders";
import { parseHhMm } from "./time";
import { translate as tr } from "../i18n";

/**
 * Where an inbox item (or, later, a push) opens. The server's `data` carries only
 * job_id / application_id / freelancer_id / dispute_id (notifications use_cases), so the type decides.
 * Null means "nothing more to open": the inbox text is the whole message.
 */
export function inboxTarget(item: { type: string; data?: Record<string, unknown> | null }): string | null {
  const d = item.data ?? {};
  const str = (k: string) => (typeof d[k] === "string" && d[k] ? (d[k] as string) : null);
  const job = str("job_id");
  const app = str("application_id");
  const conversation = str("conversation_id");
  if (conversation) return `/chat/${conversation}`;
  switch (item.type) {
    case "kyc_decided":
      return "/(auth)/kyc";
    case "plan_ending":
      return "/plan";
    case "application_accepted":
      // The next thing the freelancer does is unlock the contact.
      if (app) return job ? `/unlock/${app}?jobId=${job}` : `/unlock/${app}`;
      return job ? `/jobs/${job}` : "/applications";
    case "application_new":
    case "worker_arrived": // the list says who
    case "worker_withdrew":
      return job ? `/applicants/${job}` : null;
    case "rate_gig":
      return job ? `/rate/${job}` : null;
    case "apply_banned":
    case "no_show":
    case "no_show_voided":
      return job ? `/jobs/${job}` : "/applications";
    case "client_no_show": // "if this is wrong, open a help case"
      return job ? `/help/new?jobId=${job}` : "/help";
    case "contact_changed":
    case "second_step_changed": // staff only; "Not you?" = password and sign out everywhere
      return "/settings";
    case "profile_removed":
      return "/edit-profile";
    case "account_warning":
      return "/(tabs)/profile";
    case "account_suspended":
      return "/suspended";
    case "gig_soon":
      return job ? `/gig-day/${job}` : "/applications";
    case "gig_soon_client":
      return job ? `/applicants/${job}` : null;
    case "application_declined": // "see other gigs near you"
      return "/(tabs)/feed";
    case "rating_received":
    case "account_open":
      return "/(tabs)/profile";
    case "plan_paid":
    case "free_days":
      return "/plan";
    case "reminder":
      return isDay(d.day) ? `/calendar?day=${d.day}` : "/calendar";
    case "case_reply":
    case "case_decided":
      return str("dispute_id") ? `/help/${str("dispute_id")}` : "/help";
    default:
      return job ? `/jobs/${job}` : null;
  }
}

/**
 * Where a tap on a push opens: the same page as its inbox item, else the inbox. The data comes from
 * outside the app, so anything that doesn't look like an id or a day is left out.
 */
export function pushTarget(raw: Record<string, unknown>): string {
  const data = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string" && /^[\w-]{1,64}$/.test(v)));
  return inboxTarget({ type: typeof data.type === "string" ? data.type : "", data }) ?? "/inbox";
}

/** Is this place one of the bottom tabs? */
export const isTab = (target: string): boolean => target === "/applications" || target.startsWith("/(tabs)/");

/** The server sends quiet hours as "22:00:00"; the field shows "22:00". */
export function hhmm(t: string | null | undefined): string {
  return t ? t.slice(0, 5) : "";
}

/** One line for a menu: "Alerts within 5 km · quiet 22:00 to 07:00". No spot means no gig alerts at all. */
export function alertsSummary(p: {
  push_enabled?: boolean;
  job_alert_radius_km?: number;
  quiet_from?: string | null;
  quiet_to?: string | null;
  alert_lat?: number | null;
  alert_lng?: number | null;
}): string {
  if (p.push_enabled === false) return tr("alerts.off");
  if (p.alert_lat == null || p.alert_lng == null) return tr("alerts.noSpot");
  const within = tr("alerts.within", { km: p.job_alert_radius_km ?? 5 });
  if (!p.quiet_from || !p.quiet_to) return within;
  return `${within} · ${tr("alerts.quiet", { from: hhmm(p.quiet_from), to: hhmm(p.quiet_to) })}`;
}

export const ALERT_RADII_KM = [2, 5, 10, 25] as const;

export interface QuietHours {
  quiet_from: string | null;
  quiet_to: string | null;
}

/** Both empty = no quiet hours; both valid = on; anything else is a message for the person. */
export function parseQuietHours(from: string, to: string): QuietHours | string {
  if (!from.trim() && !to.trim()) return { quiet_from: null, quiet_to: null };
  const f = parseHhMm(from);
  const t = parseHhMm(to);
  if (!f || !t) return tr("nset.quietBad");
  if (f.h === t.h && f.m === t.m) return tr("nset.quietSame");
  const pad = (n: number) => String(n).padStart(2, "0");
  return { quiet_from: `${pad(f.h)}:${pad(f.m)}`, quiet_to: `${pad(t.h)}:${pad(t.m)}` };
}

/** IST calendar day ("2026-12-11") of a UTC instant. */
export function istDay(iso: string): string {
  return new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * U5 (11 Dec 2026): inbox grouped as on the design, "Today" then "Earlier" (IST days),
 * keeping the server's order inside each group. Empty groups are dropped.
 */
export function inboxSections<T extends { created_at: string | null }>(
  items: T[],
  now: Date = new Date(),
): { key: "today" | "earlier"; items: T[] }[] {
  const today = istDay(now.toISOString());
  const t = items.filter((i) => i.created_at != null && istDay(i.created_at) === today);
  const e = items.filter((i) => !(i.created_at != null && istDay(i.created_at) === today));
  return [
    { key: "today" as const, items: t },
    { key: "earlier" as const, items: e },
  ].filter((s) => s.items.length > 0);
}

/** "Today", "Yesterday", else "3 Dec" (IST): the line between two days in a chat. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  return istDay(iso) === istDay(now.toISOString()) ? tr("inbox.today") : shortWhen(iso, now);
}

/** The icon family for an inbox item (U5), from the types the server really sends. */
export type InboxKind = "good" | "id" | "rate" | "warning" | "general";
export function inboxKind(type: string): InboxKind {
  switch (type) {
    case "application_accepted":
    case "worker_arrived":
    case "gig_invite":
    case "gig_shown":
    case "no_show_voided":
    case "gig_boosted":
    case "plan_paid":
    case "free_days":
    case "account_open":
      return "good";
    // Also sent for a refusal, so a shield and never a tick.
    case "kyc_decided":
      return "id";
    case "rate_gig":
    case "rating_received":
      return "rate";
    case "apply_banned":
    case "no_show":
    case "client_no_show":
    case "gig_hidden":
    case "account_warning":
    case "profile_removed":
    case "account_suspended":
    case "contact_changed":
    case "second_step_changed":
    case "plan_ending":
    case "job_cancelled":
    case "worker_withdrew":
      return "warning";
    default:
      return "general";
  }
}

/**
 * Short time for a list row (U5 chats): "3:02 pm" today, "Yesterday", else "3 Dec" (IST).
 */
export function shortWhen(iso: string, now: Date = new Date()): string {
  const day = istDay(iso);
  const today = istDay(now.toISOString());
  const yesterday = istDay(new Date(now.getTime() - 86_400_000).toISOString());
  if (day === today) {
    return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })
      .format(new Date(iso))
      .toLowerCase();
  }
  if (day === yesterday) return tr("time.yesterday");
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(
    new Date(iso),
  );
}
