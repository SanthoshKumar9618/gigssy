/** Reminders people write themselves in the calendar (2 Jan 2027). */
import type { Href } from "expo-router";
import type { Schemas } from "../api/types";
import { monthDays } from "./stats";
import { istDateKey, istIso, parseHhMm } from "./time";

export type Reminder = Schemas["ReminderOut"];
export type Before = NonNullable<Schemas["ReminderBody"]["minutes_before"]>;
export const BEFORE = [0, 60, 1440] as const;
export const MAX_TEXT = 120;

/** Reminders by "2027-01-15", the day in India. */
export function remindersByDay(items: readonly Reminder[]): Map<string, Reminder[]> {
  const days = new Map<string, Reminder[]>();
  for (const r of items) {
    const day = istDateKey(0, new Date(r.at));
    days.set(day, [...(days.get(day) ?? []), r]);
  }
  return days;
}

export const isDay = (day: unknown): day is string => typeof day === "string" && /^20\d\d-(0[1-9]|1[0-2])-\d\d$/.test(day);

/** The end of the calendar: the last day of this month a year from now. */
export function lastDay(now: Date = new Date()): string {
  const [year, month] = istDateKey(0, now).split("-");
  return monthDays(`${Number(year) + 1}-${month}`).at(-1)!;
}

/** "2027-01-15" + "09:30" in India, as the server wants it. */
export function reminderAt(day: string, time: string): string {
  const { h, m } = parseHhMm(time)!;
  return istIso(day, h, m);
}

/** "09:30" in India. */
export const timeOf = (iso: string): string => new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);

/** Would the phone have buzzed already? */
export const tooLate = (at: string, before: number, now: Date = new Date()): boolean => new Date(at).getTime() - before * 60_000 <= now.getTime();

/** The calendar on one day. `n` is new each time, so the same day opens again after another was tapped. */
export const calendarOn = (day: string, n?: number): Href => `/calendar?day=${day}${n ? `&n=${n}` : ""}` as Href;
