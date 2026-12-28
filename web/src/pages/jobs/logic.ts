/** Pure helpers for the staff Jobs pages (kept apart so they are unit-tested). */
import { formatPaise } from "../../api/client";
import type { Tone } from "../users/logic";

export const JOB_STATUSES = ["open", "filled", "in_progress", "completed", "cancelled", "expired"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export function isJobStatus(s: string | null | undefined): s is JobStatus {
  return !!s && (JOB_STATUSES as readonly string[]).includes(s);
}

export function jobTone(status: string): Tone {
  if (status === "open") return "teal";
  if (status === "filled" || status === "in_progress") return "amber";
  if (status === "cancelled") return "coral";
  return "ink"; // completed, expired
}

export function applicationTone(status: string): Tone {
  if (status === "accepted" || status === "unlocked" || status === "completed") return "teal";
  if (status === "pending") return "amber";
  if (status === "no_show") return "coral";
  return "ink";
}

/** Staff can cancel only a gig that is still live (the server enforces the same). */
export function canStaffCancel(status: string): boolean {
  return status === "open" || status === "filled" || status === "in_progress";
}

/** Server rule: reason 5..300 characters. Returns a message, or null when it's fine. */
export function cancelReasonProblem(reason: string): string | null {
  const r = reason.trim();
  if (r.length < 5) return "Write at least 5 characters: the reason is kept in the audit log.";
  if (r.length > 300) return "Keep it under 300 characters.";
  return null;
}

const PAY_UNIT: Record<string, string> = { hour: "/hour", half_day: "/half day", day: "/day", fixed: " fixed" };
export function payLine(paise: number, unit: string, note: string | null | undefined): string {
  return `${formatPaise(paise)}${PAY_UNIT[unit] ?? ` ${unit}`}${note ? ` · ${note}` : ""}`;
}

/**
 * "Showing 50 of 120 jobs". The server's counts follow the status tab but not the search, so
 * with a search the total is unknown: "50+" while there are more pages.
 */
export function showingLine(shown: number, total: number, searching: boolean, more: boolean): string {
  if (searching) return `${shown}${more ? "+" : ""} ${shown === 1 && !more ? "job" : "jobs"} found`;
  return `Showing ${shown} of ${total} ${total === 1 ? "job" : "jobs"}`;
}

/** Total for the "All" chip: the server's counts are per status. */
export function totalCount(counts: Record<string, number>): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}
