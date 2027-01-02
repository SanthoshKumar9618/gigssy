/** The calendar page: one month of the person's own gigs, by the day each starts in India. */
import type { Schemas } from "../api/types";
import { trackerView } from "./myApplications";
import { jobStatusInfo } from "./postJob";
import type { Break } from "./stats";
import { istDateKey } from "./time";

export type CalendarGig = Schemas["CalendarGigOut"];
export type GigKind = CalendarGig["kind"];

/** The order of the dots and of the lists under the month. */
export const KINDS: readonly GigKind[] = ["work", "posted", "saved"];

/** Gigs by "2027-01-15"; days without one are left out. */
export function byDay(items: readonly CalendarGig[]): Map<string, CalendarGig[]> {
  const days = new Map<string, CalendarGig[]>();
  for (const g of items) {
    const day = istDateKey(0, new Date(g.starts_at));
    days.set(day, [...(days.get(day) ?? []), g]);
  }
  return days;
}

/** Agreed pay of the work finished that day. Posted gigs are money the person pays, not earns. */
export const earnedOn = (gigs: readonly CalendarGig[]): number =>
  gigs.filter((g) => g.kind === "work" && g.application_status === "completed").reduce((sum, g) => sum + g.pay_paise, 0);

export const onBreak = (day: string, away: Break | null): boolean => away != null && day >= away.from && day <= away.to;

/** The same words as on Applied and My gigs. */
export function gigState(g: CalendarGig) {
  return g.kind === "work"
    ? trackerView({ status: g.application_status ?? "pending", job_status: g.job_status })
    : jobStatusInfo(g.job_status, g.starts_at);
}

/** The day that opens with a month: today, else its first day with something on it, else the 1st. */
export function firstShown(month: string, today: string, days: Iterable<string>): string {
  return today.startsWith(month) ? today : ([...days].sort()[0] ?? `${month}-01`);
}
