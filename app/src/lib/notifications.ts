import { parseHhMm } from "./time";
import { translate as tr } from "../i18n";

/**
 * Where an inbox item (or, later, a push) opens. The server's `data` carries only
 * job_id / application_id / freelancer_id (notifications use_cases), so the type decides.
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
    case "police_decided":
      return "/police-check";
    case "plan_ending":
      return "/plan";
    case "application_accepted":
      // The next thing the freelancer does is unlock the contact.
      if (app) return job ? `/unlock/${app}?jobId=${job}` : `/unlock/${app}`;
      return job ? `/jobs/${job}` : "/applications";
    case "rate_gig":
      return job ? `/rate/${job}` : null;
    case "apply_banned":
    case "no_show":
    case "no_show_voided":
      return job ? `/jobs/${job}` : "/applications";
    case "account_warning":
    case "account_suspended":
      return "/(tabs)/profile";
    default:
      return job ? `/jobs/${job}` : null;
  }
}

/** The server sends quiet hours as "22:00:00"; the field shows "22:00". */
export function hhmm(t: string | null | undefined): string {
  return t ? t.slice(0, 5) : "";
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
function istDay(iso: string): string {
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

/** The icon family for an inbox item (U5), from the types the server really sends. */
export type InboxKind = "good" | "rate" | "warning" | "general";
export function inboxKind(type: string): InboxKind {
  switch (type) {
    case "application_accepted":
    case "kyc_decided":
    case "police_decided":
    case "no_show_voided":
      return "good";
    case "rate_gig":
      return "rate";
    case "apply_banned":
    case "no_show":
    case "account_warning":
    case "account_suspended":
    case "plan_ending":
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
