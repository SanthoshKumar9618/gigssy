import type { Schemas } from "../api/types";
import { type StringKey, translate } from "../i18n";
import { formatRupeesFromPaise } from "./format";
import { monthLabel } from "./money";
import { istDateKey } from "./time";

export type WorkStats = Schemas["WorkStatsOut"];
export type HiringStats = Schemas["HiringStatsOut"];
export type Availability = Schemas["AvailabilityBody"];

/** The server's limits for a monthly goal, in rupees. */
export const GOAL_MIN = 100;
export const GOAL_MAX = 1_000_000;

/** "2026-12" -> "December". */
export const monthName = (month: string): string => monthLabel(month).split(" ")[0];

/** "2026-12-21" -> "21 Dec". */
export function shortDay(isoDay: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${isoDay}T00:00:00Z`));
}

/** The top of a chart: the next round number (1, 2, 5, 10, 20 ...), so the lines have easy values. */
export function niceTop(max: number): number {
  if (max <= 0) return 1;
  const ten = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= max)!;
}

/** Half an hour is "30m", ninety minutes "1.5h", two days "2d". */
export function shortDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  if (hours < 48) return `${Number(hours.toFixed(hours < 10 ? 1 : 0))}h`;
  return `${Math.round(hours / 24)}d`;
}

/** This month against last month up to the same day; null when neither has a gig. */
export function againstBefore(s: Pick<WorkStats, "earned_paise" | "earned_before_paise">): { up: boolean; text: string } | null {
  if (s.earned_paise === 0 && s.earned_before_paise === 0) return null;
  const more = s.earned_paise - s.earned_before_paise;
  if (more === 0) return { up: true, text: translate("perf.sameAsBefore") };
  return {
    up: more > 0,
    text: translate(more > 0 ? "perf.moreThanBefore" : "perf.lessThanBefore", { amount: formatRupeesFromPaise(Math.abs(more)) }),
  };
}

export interface GoalView {
  /** Never rounded up: 100 only when it is reached. */
  percent: number;
  reached: boolean;
  /** "3 more gigs like Stage crew get you there."; null without a finished gig to compare with. */
  toGo: string | null;
}

export function goalView(s: Pick<WorkStats, "earned_paise" | "goal_paise" | "last_gig_title" | "last_gig_paise">): GoalView | null {
  if (!s.goal_paise) return null;
  const left = s.goal_paise - s.earned_paise;
  const percent = Math.min(100, Math.floor((s.earned_paise / s.goal_paise) * 100));
  if (left <= 0) return { percent, reached: true, toGo: null };
  if (!s.last_gig_title || !s.last_gig_paise) return { percent, reached: false, toGo: null };
  const n = Math.ceil(left / s.last_gig_paise);
  return {
    percent,
    reached: false,
    toGo: translate(n === 1 ? "goal.oneMore" : "goal.nMore", { n, title: s.last_gig_title }),
  };
}

/** What someone typed as a goal, in paise; or what is wrong with it. */
export function parseGoal(text: string): number | string {
  const rupees = Number(text.replace(/[,\s₹]/g, ""));
  if (!Number.isInteger(rupees) || rupees < GOAL_MIN || rupees > GOAL_MAX) {
    return translate("goal.wrong", { min: formatRupeesFromPaise(GOAL_MIN * 100), max: formatRupeesFromPaise(GOAL_MAX * 100) });
  }
  return rupees * 100;
}

export interface GigBadge {
  code: string;
  name: string;
  earned: boolean;
  /** How far: "3 of 5". */
  progress: string;
}

/**
 * Counted from the same numbers as the page, so a badge can also go away again (a no-show). "Always
 * on time" from the design isn't here: arriving is the worker's own word, nobody checks the hour.
 */
export function badges(s: WorkStats, policeCleared: boolean): GigBadge[] {
  const count = (code: string, name: StringKey, have: number, need: number): GigBadge => ({
    code,
    name: translate(name),
    earned: have >= need,
    progress: translate("goal.xOfY", { x: Math.min(have, need), y: need }),
  });
  return [
    count("first", "goal.badgeFirst", s.gigs_done, 1),
    count("stars", "goal.badgeStars", s.five_star_count, 10),
    s.no_shows > 0
      ? { code: "there", name: translate("goal.badgeThere"), earned: false, progress: translate("goal.hasNoShow") }
      : count("there", "goal.badgeThere", s.gigs_done, 5),
    {
      code: "police",
      name: translate("applicant.policeVerified"),
      earned: policeCleared,
      progress: translate("goal.notYet"),
    },
    count("repeat", "goal.badgeRepeat", s.repeat_clients, 5),
    count("fifty", "goal.badgeFifty", s.gigs_done, 50),
  ];
}

// ---------------------------------------------------------------- when can you work
export type Slot = Availability["week"][number];
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const PARTS = ["morning", "afternoon", "evening"] as const;
export const slot = (day: (typeof DAYS)[number], part: (typeof PARTS)[number]): Slot => `${day}_${part}`;

export function toggleSlot(week: readonly Slot[], s: Slot): Slot[] {
  return week.includes(s) ? week.filter((x) => x !== s) : [...week, s];
}

/** The whole day on; or off, when all of it was on. */
export function toggleDay(week: readonly Slot[], day: (typeof DAYS)[number]): Slot[] {
  const all = PARTS.map((p) => slot(day, p));
  const others = week.filter((s) => !all.includes(s));
  return all.every((s) => week.includes(s)) ? others : [...others, ...all];
}

export interface Break {
  from: string;
  to: string;
}

/** First tap = the first day, second = the last. A tap before the first day, or a third, starts again. */
export function pickBreak(now: { from: string | null; to: string | null }, day: string): { from: string; to: string | null } {
  return now.from && !now.to && day >= now.from ? { from: now.from, to: day } : { from: day, to: null };
}

export const breakText = (b: Break): string => (b.from === b.to ? shortDay(b.from) : `${shortDay(b.from)} – ${shortDay(b.to)}`);

/** The days of a month in weeks from Monday; null before the 1st. */
export function monthDays(month: string): (string | null)[] {
  const first = new Date(`${month}-01T00:00:00Z`);
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const before = (first.getUTCDay() + 6) % 7;
  return [...Array<null>(before).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
}

/** Breaks can be planned up to a year ahead. */
export const lastBreakDay = (now: Date = new Date()): string => istDateKey(364, now);
