import type { SafetyReportItem } from "../../api/types";

/** Pure helpers for reports and suspensions (kept apart so they are unit-tested). */

export const AUTO_HIDE_AT = 3; // BR-20: 3 different reporters in 24 h hides the account

/** An open report for one of these keeps the account from being erased (Safety's `evidence_about`). */
export const SERIOUS_REASONS: readonly string[] = ["harassment", "fraud", "unsafe"];

export type ReportStatus = SafetyReportItem["status"];

export const REPORT_TABS: Array<{ value: ReportStatus; label: string; empty: string }> = [
  { value: "open", label: "Open", empty: "No open reports. All clear." },
  { value: "actioned", label: "Warned or suspended", empty: "No report has led to a warning or suspension yet." },
  { value: "dismissed", label: "Dismissed", empty: "No dismissed reports." },
];

export function parseStatus(raw: string | null): ReportStatus {
  return REPORT_TABS.find((t) => t.value === raw)?.value ?? "open";
}

/** Empty = until lifted; otherwise a whole number of days, 1 to 365 (the server's limits). */
export function daysValid(days: string): boolean {
  return days === "" || (/^\d{1,3}$/.test(days) && Number(days) >= 1 && Number(days) <= 365);
}

/** The server wants 3 to 300 characters for every safety note. */
export function noteValid(note: string): boolean {
  const n = note.trim().length;
  return n >= 3 && n <= 300;
}

export function reportersLabel(n: number): string {
  return `${n} ${n === 1 ? "reporter" : "reporters"} in 24 h`;
}

/** What the account looks like to other people right now. */
export function suspensionLabel(by: SafetyReportItem["suspended_by"]): string | null {
  if (by === "auto") return "hidden automatically";
  if (by === "staff") return "suspended";
  return null;
}

/** Dismiss and warn leave a hide in place, so say it: nobody would notice otherwise. */
export function resolvedMessage(action: "dismiss" | "warn" | "suspend", userSuspended: boolean): string {
  const done = { dismiss: "Report dismissed.", warn: "Warning sent.", suspend: "Account suspended." }[action];
  return action !== "suspend" && userSuspended
    ? `${done} The account is still hidden or suspended: reinstate it if they should be back.`
    : done;
}
