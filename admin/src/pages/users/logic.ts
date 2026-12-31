/** Pure helpers for the staff user pages (kept apart so they are unit-tested). */

import type { AccountStatus, AdminUserDetail, ProfilePart } from "../../api/types";

type UserTab = AccountStatus | "all" | "online" | "offline";

export const USER_TABS: Array<{ value: UserTab; label: string; empty: string }> = [
  { value: "all", label: "All", empty: "No accounts yet." },
  { value: "online", label: "Online", empty: "Nobody has the app open right now." },
  { value: "offline", label: "Offline", empty: "Everybody has the app open right now." },
  { value: "active", label: "Active", empty: "No active account." },
  { value: "suspended", label: "Suspended", empty: "Nobody is suspended." },
  { value: "deletion_pending", label: "Deletion pending", empty: "Nobody has asked to delete their account." },
  { value: "deleted", label: "Deleted", empty: "No account has been deleted." },
];

/** The server lists people by being online for admins only: some hide it from everybody else. */
export const userTabs = (isAdmin: boolean) => USER_TABS.filter((t) => isAdmin || (t.value !== "online" && t.value !== "offline"));

/** What a tab asks the server for: an account status, or who has the app open. */
export function tabFilter(tab: UserTab): { status?: AccountStatus; online?: boolean } {
  if (tab === "all") return {};
  return tab === "online" || tab === "offline" ? { online: tab === "online" } : { status: tab };
}

/** "1 min ago", "3 h ago", "2 d ago", then the date. */
export function lastSeen(iso: string, now = Date.now()): string {
  const min = Math.max(1, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} h ago`;
  return min < 7 * 1440 ? `${Math.floor(min / 1440)} d ago` : day(iso);
}

/** The name everybody has before they type one; the same words as on the server. */
export const PLACEHOLDER_NAME = "Gigssy User";

/** A7: what staff can take away. A name that was checked with an ID stays. */
export function removableParts(u: Pick<AdminUserDetail, "status" | "kyc_status" | "display_name" | "bio" | "avatar_url">): ProfilePart[] {
  if (u.status === "deleted") return [];
  const parts: ProfilePart[] = [];
  if (u.avatar_url) parts.push("photo");
  if (u.display_name !== PLACEHOLDER_NAME && u.kyc_status !== "verified") parts.push("name");
  if (u.bio) parts.push("bio");
  return parts;
}

export type Tone = "amber" | "teal" | "coral" | "ink";

/**
 * What the search box will match, so staff know before they press Search. The server
 * matches a phone only as a FULL number (through its hash); there is no partial number
 * search on purpose, so a part of a number is searched as a name and finds nothing.
 */
export function describeQuery(raw: string): { ok: boolean; hint: string } {
  const q = raw.trim();
  if (q.length < 2) return { ok: false, hint: "Type at least 2 characters." };
  const digits = q.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (/^\d+$/.test(digits)) {
    return digits.length >= 10
      ? { ok: true, hint: "Searching by the full mobile number." }
      : { ok: false, hint: "Enter the full 10-digit mobile number (part of a number is not searched)." };
  }
  if (q.includes("@")) {
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q)
      ? { ok: true, hint: "Searching by the full email address." }
      : { ok: false, hint: "Enter the full email address (part of one is not searched)." };
  }
  return { ok: true, hint: "Searching names that contain this text." };
}

export function accountTone(status: string): Tone {
  if (status === "active") return "teal";
  if (status === "suspended" || status === "deleted") return "coral";
  return "amber"; // deletion_pending
}

export function badgeTone(status: string): Tone {
  if (status === "verified" || status === "cleared") return "teal";
  if (status === "rejected" || status === "expired") return "coral";
  if (status === "in_review") return "amber";
  return "ink"; // none
}

export const label = (s: string) => s.replace(/_/g, " ");

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

/** With seconds: gateway calls often come in the same minute. */
export const toTheSecond = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium" });

/** "2 Nov 2026": the day in India, for dates where the hour doesn't matter. */
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const day = (iso: string) => DAY.format(new Date(iso));

/** A suspension still in force: not lifted and either open-ended or ending in the future. */
export function isActiveSuspension(
  s: { lifted_at: string | null; ends_at: string | null },
  now: Date = new Date()
): boolean {
  if (s.lifted_at) return false;
  return s.ends_at == null || new Date(s.ends_at) > now;
}
