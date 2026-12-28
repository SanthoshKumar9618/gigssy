import type { Schemas } from "../api/types";
import { translate as tr } from "../i18n";
import { formatStart } from "./format";

/** The day of the gig, for the worker (redesign 6.7). The server holds the rules; this decides what to SHOW. */
type Job = Pick<
  Schemas["JobDetailOut"],
  "status" | "starts_at" | "ends_at" | "client_name" | "my_application_status" | "my_accepted_at" | "my_unlocked_at" | "my_arrived_at"
>;

export const ARRIVE_BEFORE_MIN = 120; // same as ARRIVE_BEFORE in the backend's jobs/domain/models.py

const LIVE = ["open", "filled", "in_progress"];

/** An unlocked contact on a gig that isn't over: the page has something to do. */
export const hasGigDay = (job: { status: string; my_application_status?: string | null }): boolean =>
  job.my_application_status === "unlocked" && LIVE.includes(job.status);

export type Arrival = { kind: "none" } | { kind: "early"; from: Date } | { kind: "open" } | { kind: "told"; at: string };

/** What the page can say about "I've arrived". */
export function arrival(job: Job, now: Date): Arrival {
  if (!hasGigDay(job)) return { kind: "none" };
  if (job.my_arrived_at) return { kind: "told", at: job.my_arrived_at };
  const from = new Date(Date.parse(job.starts_at) - ARRIVE_BEFORE_MIN * 60_000);
  if (now < from) return { kind: "early", from };
  return now.getTime() <= Date.parse(job.ends_at) ? { kind: "open" } : { kind: "none" };
}

/** The pill at the top: "Starts in 40 min", "Under way", "Ended", or the day while it is far off. */
export function startsLabel(job: Pick<Job, "status" | "starts_at" | "ends_at">, now: Date): string {
  if (job.status === "completed") return tr("track.completed");
  const min = Math.ceil((Date.parse(job.starts_at) - now.getTime()) / 60_000);
  if (min <= 0) return tr(now.getTime() <= Date.parse(job.ends_at) ? "gigday.underWay" : "gigday.ended");
  if (min < 60) return tr("gigday.inMin", { min });
  if (min < 12 * 60) return tr("gigday.inHours", { h: Math.floor(min / 60), min: min % 60 });
  return formatStart(job.starts_at, now);
}

export interface DayStep {
  key: "accepted" | "unlocked" | "there" | "work" | "rate";
  state: "done" | "now" | "next";
  title: string;
  sub?: string;
}

/**
 * Accepted -> contact -> there -> work done -> ratings. `toRate`: people still to rate, unknown
 * while loading. A finished gig with nobody left to rate has no last step.
 */
export function gigDaySteps(job: Job, toRate: number | undefined, now: Date): DayStep[] {
  const client = job.client_name ?? tr("chats.client");
  const done = job.my_application_status === "completed";
  const unlocked = done || job.my_application_status === "unlocked";
  const arrived = job.my_arrived_at;
  const when = (iso: string | null | undefined) => (iso ? formatStart(iso, now) : undefined);
  const onTheWay = arrival(job, now).kind === "open";
  const steps: DayStep[] = [
    { key: "accepted", state: "done", title: tr("track.accepted"), sub: when(job.my_accepted_at) },
    {
      key: "unlocked",
      state: unlocked ? "done" : "now",
      title: tr("gigday.unlocked"),
      sub: unlocked ? when(job.my_unlocked_at) : tr("track.acceptedHint"),
    },
    {
      key: "there",
      state: arrived || done ? "done" : unlocked ? "now" : "next",
      title: tr(arrived ? "gigday.arrived" : onTheWay ? "gigday.onTheWay" : "gigday.getThere"),
      sub: arrived ? when(arrived) : done ? undefined : onTheWay ? tr("gigday.tapThere") : when(job.starts_at),
    },
    {
      key: "work",
      state: done ? "done" : arrived ? "now" : "next",
      title: tr("gigday.work"),
      sub: done ? undefined : tr("gigday.workHint", { name: client }),
    },
  ];
  if (!done || toRate !== 0) {
    steps.push({ key: "rate", state: done && toRate ? "now" : "next", title: tr("gigday.rate"), sub: tr("gigday.rateHint") });
  }
  return steps;
}
