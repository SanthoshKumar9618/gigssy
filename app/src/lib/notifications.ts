import { parseHhMm } from "./time";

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
    case "application_accepted":
      // The next thing the freelancer does is unlock the contact.
      if (app) return job ? `/unlock/${app}?jobId=${job}` : `/unlock/${app}`;
      return job ? `/jobs/${job}` : "/(tabs)/applications";
    case "rate_gig":
      return job ? `/rate/${job}` : null;
    case "apply_banned":
    case "no_show":
      return job ? `/jobs/${job}` : "/(tabs)/applications";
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
  if (!f || !t) return "Use 24-hour times for both, e.g. 22:00 and 07:00, or leave both empty.";
  if (f.h === t.h && f.m === t.m) return "Start and end can't be the same time.";
  const pad = (n: number) => String(n).padStart(2, "0");
  return { quiet_from: `${pad(f.h)}:${pad(f.m)}`, quiet_to: `${pad(t.h)}:${pad(t.m)}` };
}
