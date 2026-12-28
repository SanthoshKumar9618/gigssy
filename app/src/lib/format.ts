/** Money is paise (integers) everywhere; only the UI turns it into rupees. */
export function formatRupeesFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

import { type StringKey, translate } from "../i18n";
import { istDateKey } from "./time";

const PAY_UNIT: Record<string, StringKey> = {
  hour: "payUnit.hour",
  half_day: "payUnit.half_day",
  day: "payUnit.day",
  fixed: "payUnit.fixed",
};

/** What the pay is for: "per hour", "fixed"... An unknown unit from a newer API is shown as is. */
export const payUnitLabel = (unit: string): string => {
  const key = PAY_UNIT[unit];
  return key ? translate(key) : unit.replace(/_/g, " ");
};

/** The API speaks UTC; people in India read IST. */
export function formatUtcToIst(isoUtc: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoUtc));
}

/** "2026-12-22" -> "22 Dec 2026"; null when the text is not a full date. */
export function formatDay(isoDay: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) return null;
  const day = new Date(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", dateStyle: "medium" }).format(day);
}

/** The time on an Indian clock: "3:30 pm". */
export function clock(at: Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(at).toLowerCase();
}

/** When a gig ends: the time alone, with the day only if it isn't the day it starts. */
export function formatEnd(startUtc: string, endUtc: string, now: Date = new Date()): string {
  const end = new Date(endUtc);
  return istDateKey(0, new Date(startUtc)) === istDateKey(0, end) ? clock(end) : formatStart(endUtc, now);
}

/** When a gig starts, as people say it: "Today, 3:30 pm", "Tomorrow, 9:00 am", "Sat, 13 Dec, 9:00 am". */
export function formatStart(isoUtc: string, now: Date = new Date()): string {
  const at = new Date(isoUtc);
  const key = istDateKey(0, at);
  const day =
    key === istDateKey(0, now)
      ? translate("job.today")
      : key === istDateKey(1, now)
        ? translate("day.tomorrow")
        : new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(at);
  return `${day}, ${clock(at)}`;
}
