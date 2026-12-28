/** Pure helpers for the police-check review (kept apart so they are unit-tested). */

import type { DecidedPoliceStatus } from "../../api/types";

const MAX_YEARS = 5;

export const DECIDED_POLICE_TABS: Array<{ value: DecidedPoliceStatus; label: string; empty: string }> = [
  { value: "cleared", label: "Approved", empty: "No certificate has been approved yet." },
  { value: "rejected", label: "Rejected", empty: "No certificate has been rejected." },
  { value: "expired", label: "Expired", empty: "No approved certificate has run out." },
];

/** Today's date in India, as YYYY-MM-DD: certificates carry Indian dates. */
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

/** Why "Approve" can't be pressed yet, or null. */
export function clearProblem(validUntil: string, hasCertificate: boolean, today: string): string | null {
  if (!hasCertificate) return "There is no certificate to check, so this can only be rejected.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return "To approve, enter the date the certificate is valid until.";
  if (validUntil <= today) return "That date isn't in the future. Reject it and they can send a newer one.";
  const limit = `${Number(today.slice(0, 4)) + MAX_YEARS}${today.slice(4)}`;
  if (validUntil > limit) return `More than ${MAX_YEARS} years ahead: check the year.`;
  return null;
}

export function minutesSince(iso: string | null, now: Date = new Date()): number {
  return iso ? Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)) : 0;
}

/** Police checks have no 2-hour promise like KYC: amber after a day, red after two. */
export function waitTone(minutes: number): "teal" | "amber" | "coral" {
  if (minutes >= 2 * 24 * 60) return "coral";
  return minutes >= 24 * 60 ? "amber" : "teal";
}

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)} days`;
}
