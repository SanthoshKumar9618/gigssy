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
