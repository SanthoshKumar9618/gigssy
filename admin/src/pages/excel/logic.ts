import type { ExcelFilter, ExcelKind, ExcelReport } from "../../api/types";

/** Pure helpers for the Excel reports page (kept apart so they are unit-tested). */

export const REPORT_TEXT: Record<ExcelKind, { title: string; hint: string }> = {
  monthly: { title: "Month by month", hint: "Jobs, applications, hires, new accounts and money for each month" },
  monthly_jobs: { title: "Jobs by month and category", hint: "How many jobs per month, city and category, and how they ended" },
  users: { title: "Users", hint: "Name, mobile, email, ID check, city, skills, rating, plan" },
  jobs: { title: "Jobs", hint: "Every job with its client, pay, dates, places and status" },
  applications: { title: "Applications", hint: "Who applied to which job, who was hired, arrived and was paid" },
  payments: { title: "Payments", hint: "Plans, boosts and old contact fees, with GST and refunds" },
  refunds: { title: "Refunds", hint: "What went back to whom, and why" },
  id_checks: { title: "ID checks", hint: "Who was approved or refused, when and by whom. No ID photos" },
  reports: { title: "Reports", hint: "Complaints about people, and what staff decided" },
  disputes: { title: "Disputes", hint: "Help cases about a job or an account, and their result" },
  no_shows: { title: "No-shows", hint: "Hired workers who didn't come" },
  suspensions: { title: "Suspensions", hint: "Blocked accounts, with reason and dates" },
  ratings: { title: "Ratings", hint: "Stars and comments" },
  all: { title: "Everything", hint: "One file with a sheet for each of the reports above" },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today in India, as YYYY-MM-DD. */
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export interface Period {
  label: string;
  first_day: string;
  last_day: string;
}

/** The periods people ask for most, by the calendar in India. */
export function periods(today: string): Period[] {
  const [year, month] = today.split("-").map(Number);
  const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  return [
    { label: "This month", first_day: iso(year, month - 1, 1), last_day: today },
    { label: "Last month", first_day: iso(year, month - 2, 1), last_day: iso(year, month - 1, 0) },
    { label: "Last 3 months", first_day: iso(year, month - 3, 1), last_day: today },
    { label: "This year", first_day: iso(year, 0, 1), last_day: today },
    { label: "All time", first_day: "", last_day: "" },
  ];
}

/** Only what this report takes: a filter left over from another report is not sent. */
export function filterFor(report: ExcelReport, params: URLSearchParams): ExcelFilter {
  const out: ExcelFilter = {};
  for (const key of ["first_day", "last_day"] as const) {
    const v = params.get(key);
    if (v && DAY.test(v)) out[key] = v;
  }
  for (const key of report.filters) {
    const v = params.get(key);
    if (v && (key !== "status" || report.statuses.includes(v))) out[key] = v;
  }
  return out;
}

export function dayProblem(f: ExcelFilter): string | null {
  return f.first_day && f.last_day && f.first_day > f.last_day ? "“From” is after “To”." : null;
}
