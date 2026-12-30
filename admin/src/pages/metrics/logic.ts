import { formatPaise } from "../../api/client";
import type { Cohort, WeekMetrics, WeeklyMetrics } from "../../api/types";

/**
 * F5.3 weekly metrics page: formatting and the CSV export, kept apart from the page so they're
 * unit-tested. The numbers come from the server; nothing here computes a metric.
 */
export const WEEK_CHOICES = [4, 8, 12, 26] as const;

/** "8 Dec" for the Monday that starts an IST week (no timezone shift: it's a calendar date). */
export function weekLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export const pctText = (v: number | null) => (v === null ? "—" : `${v}%`);
export function minutesText(v: number | null): string {
  if (v === null) return "—";
  if (v < 60) return `${Math.round(v)} min`;
  return `${(v / 60).toFixed(1)} h`;
}

/** The three seed-round numbers (doc 10) need at least 8 full weeks of data. */
export function fullWeeksWithData(weeks: WeekMetrics[]): number {
  return weeks.filter((w) => !w.partial && w.unlocks + w.finished + w.applications > 0).length;
}

/** The week that's still running, or the newest one. The API sends the newest first. */
export const currentWeek = (weeks: WeekMetrics[]): WeekMetrics | undefined => weeks.find((w) => w.partial) ?? weeks[0];

/** Round grid lines from 0 to just above `max`, at most 5 of them, never a fraction. */
export function axisTicks(max: number): number[] {
  let step = 1;
  for (let ten = 1; step * 4 < max; ten *= 10) step = [1, 2, 5, 10].map((n) => n * ten).find((n) => n * 4 >= max) ?? 10 * ten;
  const ticks = [0];
  do ticks.push(ticks.length * step);
  while (ticks[ticks.length - 1] < max);
  return ticks;
}

// ---------------------------------------------------------------- CSV
/** RFC 4180: quote when needed, double the quotes. Also stops "=cmd" formula injection. */
export function csvCell(v: string | number | boolean | null): string {
  if (v === null) return "";
  let s = String(v);
  if (/^[=+\-@]/.test(s) && typeof v === "string") s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Array<Array<string | number | boolean | null>>): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const rupees = (paise: number) => (paise / 100).toFixed(2);

/** One row per week, oldest first (how a spreadsheet chart reads it). Money in rupees. */
export function weeklyCsv(m: WeeklyMetrics): string {
  const header = [
    "week_start_ist",
    "complete_week",
    "new_freelancers",
    "new_clients",
    "jobs_posted",
    "applications",
    "hires",
    "unlocks",
    "unlock_to_hire_pct",
    "median_response_minutes",
    "gigs_finished",
    "no_shows",
    "no_show_rate_pct",
    "unlock_revenue_inr",
    "boost_revenue_inr",
    "plan_revenue_inr",
  ];
  const rows = [...m.weeks].reverse().map((w) => [
    w.week_start,
    !w.partial,
    w.new_freelancers,
    w.new_clients,
    w.jobs_posted,
    w.applications,
    w.hires,
    w.unlocks,
    w.unlock_to_hire_pct,
    w.median_response_minutes,
    w.finished,
    w.no_shows,
    w.no_show_rate_pct,
    rupees(w.unlock_paid_paise),
    rupees(w.boost_paid_paise),
    rupees(w.plan_paid_paise),
  ]);
  return toCsv(header, rows);
}

/** Both cohort tables in one file, a "role" column telling them apart. */
export function cohortCsv(m: WeeklyMetrics): string {
  const header = ["role", "signup_week_ist", "size", "week1_active_pct", "week2_active_pct", "week3_active_pct", "week4_active_pct"];
  const rows = (role: string, list: Cohort[]) =>
    [...list].reverse().map((c) => [role, c.week_start, c.size, ...c.retention_pct.slice(0, 4)]);
  return toCsv(header, [...rows("freelancer", m.freelancer_cohorts), ...rows("client", m.client_cohorts)]);
}

export const csvName = (kind: "weekly" | "cohorts", generatedAt: string) => `gigssy-${kind}-${generatedAt.slice(0, 10)}.csv`;

export const moneyText = (paise: number) => formatPaise(paise);
