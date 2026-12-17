/** Gigssy is India-only: times people type are IST (UTC+05:30); the API gets UTC/offset ISO. */
const IST_OFFSET_MS = 330 * 60_000;

/** "YYYY-MM-DD" of today (+ offset days) in IST, whatever the phone's own time zone is. */
export function istDateKey(offsetDays = 0, now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** "09:30" / "9:30" / "18:00" -> {h, m}; anything else -> null. */
export function parseHhMm(text: string): { h: number; m: number } | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, m: min };
}

/** An IST wall-clock time as an ISO string with offset, e.g. 2026-12-04T09:30:00+05:30. */
export function istIso(dateKey: string, h: number, m: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dateKey}T${pad(h)}:${pad(m)}:00+05:30`;
}

export interface Time12h {
  /** 1 to 12 */
  h: number;
  m: number;
  pm: boolean;
}

const hhmm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

/** "13:30" -> 1:30 PM as parts; null when it isn't a time. */
export function timeTo12h(text: string): Time12h | null {
  const t = parseHhMm(text);
  return t && { h: t.h % 12 || 12, m: t.m, pm: t.h >= 12 };
}

/** The way back: 12 AM is 00:00 and 12 PM is 12:00. */
export function timeFrom12h({ h, m, pm }: Time12h): string {
  return hhmm((h % 12) + (pm ? 12 : 0), m);
}

/** "13:30" -> "1:30 PM". Anything else is shown as it is. */
export function formatTime(text: string): string {
  const t = timeTo12h(text);
  return t ? `${t.h}:${String(t.m).padStart(2, "0")} ${t.pm ? "PM" : "AM"}` : text;
}

/** When a gig that starts at `start` and takes `hours` ends; null until both are known. */
export function endTime(start: string, hours: number): { time: string; nextDay: boolean } | null {
  const t = parseHhMm(start);
  if (!t || !(hours > 0)) return null;
  const total = t.h * 60 + t.m + Math.round(hours * 60);
  return { time: hhmm(Math.floor(total / 60) % 24, total % 60), nextDay: total >= 24 * 60 };
}

/** One hour more or less, between 1 and 24. */
export function stepHours(hours: string, by: 1 | -1): string {
  const n = Number(hours);
  return String(Math.min(24, Math.max(1, (Number.isFinite(n) ? Math.floor(n) : 1) + by)));
}

/** Where the time sheet opens: today, the first full hour at least 1 hour away; else 9:00. */
export function suggestedStart(dayOffset: number, now: Date = new Date()): string {
  if (dayOffset > 0) return "09:00";
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const h = ist.getUTCHours() + (ist.getUTCMinutes() > 0 ? 2 : 1);
  return h > 23 ? "23:00" : hhmm(h, 0);
}
