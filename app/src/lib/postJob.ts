import type { Coords } from "./location";
import { istDateKey, istIso, parseHhMm } from "./time";

/**
 * The post-a-gig form as plain data, its checks and the API body. Kept out of the screen so
 * the rules are unit-tested and match the server's `PostJobBody` limits one for one.
 */
export type PayUnit = "hour" | "half_day" | "day" | "fixed";

export interface PostJobForm {
  category: string | null;
  title: string;
  description: string;
  pay: string;
  payUnit: PayUnit;
  payNote: string;
  slots: string;
  dayOffset: number;
  startTime: string;
  hours: string;
  areaLabel: string;
  address: string;
}

export type PostJobErrors = Partial<Record<keyof PostJobForm | "pin", string>>;

// Server limits (backend jobs/api/router.py PostJobBody).
export const MIN_PAY_RUPEES = 50;
export const MAX_PAY_RUPEES = 100_000;
export const MAX_SLOTS = 20;

function startIso(form: PostJobForm, now: Date): string | null {
  const start = parseHhMm(form.startTime);
  if (!start) return null;
  return istIso(istDateKey(form.dayOffset, now), start.h, start.m);
}

export function validatePostJob(form: PostJobForm, pin: Coords | null, now: Date = new Date()): PostJobErrors {
  const e: PostJobErrors = {};
  if (!form.category) e.category = "Pick a category.";
  if (form.title.trim().length < 5) e.title = "At least 5 characters.";
  if (form.description.trim().length < 10) e.description = "Describe the work in at least 10 characters.";
  const pay = Number(form.pay);
  if (!form.pay.trim() || !Number.isFinite(pay) || pay < MIN_PAY_RUPEES) e.pay = `At least ₹${MIN_PAY_RUPEES}.`;
  else if (pay > MAX_PAY_RUPEES) e.pay = `At most ₹${MAX_PAY_RUPEES.toLocaleString("en-IN")}.`;
  if (form.payNote.trim().length > 80) e.payNote = "Keep it under 80 characters.";
  const slots = Number(form.slots);
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) e.slots = `1 to ${MAX_SLOTS}.`;
  const iso = startIso(form, now);
  if (!iso) e.startTime = "Use 24-hour time, e.g. 09:30 or 18:00.";
  else if (new Date(iso).getTime() < now.getTime()) e.startTime = "That time has already passed.";
  const h = Number(form.hours);
  if (!form.hours.trim() || !Number.isFinite(h) || h <= 0 || h > 24) e.hours = "1 to 24 hours.";
  if (form.areaLabel.trim().length < 2) e.areaLabel = "Name the area, e.g. Indiranagar.";
  if (form.address.trim().length < 5) e.address = "Enter the full address.";
  if (!pin) e.pin = "Pin the gig's location first.";
  return e;
}

/** Only call after validatePostJob returned no errors. */
export function buildPostJobBody(form: PostJobForm, pin: Coords, now: Date = new Date()) {
  const startsAt = startIso(form, now)!;
  const endsAt = new Date(new Date(startsAt).getTime() + Number(form.hours) * 3600_000).toISOString();
  const note = form.payNote.trim();
  return {
    category_code: form.category!,
    title: form.title.trim(),
    description: form.description.trim(),
    pay_amount_paise: Math.round(Number(form.pay) * 100),
    pay_unit: form.payUnit,
    pay_note: note || null,
    slots: Number(form.slots),
    urgency: form.dayOffset === 0 ? ("today" as const) : ("normal" as const),
    starts_at: startsAt,
    ends_at: endsAt,
    lat: pin.lat,
    lng: pin.lng,
    area_label: form.areaLabel.trim(),
    address: form.address.trim(),
  };
}

/** Job status -> words and badge tone, for "My posts" and the success screen. */
export const JOB_STATUS: Record<string, { label: string; tone: "teal" | "amber" | "neutral" | "coral" }> = {
  open: { label: "Open", tone: "teal" },
  filled: { label: "Filled", tone: "amber" },
  in_progress: { label: "In progress", tone: "amber" },
  completed: { label: "Completed", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "coral" },
  expired: { label: "Expired", tone: "neutral" },
};

export function jobStatusInfo(status: string) {
  return JOB_STATUS[status] ?? { label: status.replace(/_/g, " "), tone: "neutral" as const };
}

export type MyPostsFilter = "active" | "past" | "all";
const ACTIVE = new Set(["open", "filled", "in_progress"]);

export function filterMyPosts<T extends { status: string }>(jobs: T[], filter: MyPostsFilter): T[] {
  if (filter === "all") return jobs;
  return jobs.filter((j) => ACTIVE.has(j.status) === (filter === "active"));
}
