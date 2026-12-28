import { type StringKey, translate } from "../i18n";
import type { Coords } from "./location";
import { istDateKey, istIso, parseHhMm } from "./time";

/**
 * The post-a-gig form as plain data, its checks and the API body. Kept out of the screen so
 * the rules are unit-tested and match the server's `PostJobBody` limits one for one.
 */
export type PayUnit = "hour" | "half_day" | "day" | "fixed";

/**
 * BR-06: every nearby worker sees the area label before any unlock, so it may name a
 * neighbourhood ("Koramangala 5th Block") but not a door, street, PIN or phone number.
 * Same rules as the server (`jobs.domain.models.area_label_too_exact`, error AREA_TOO_EXACT);
 * both are tested against contracts/area_label_cases.json. The server is the gate; this only
 * shows the message on the field before sending.
 */
const ADDRESS_PATTERNS = [
  /\b\d+\s*(st|nd|rd|th)?\s*(cross|main)\b/, // "5th Cross", "8th Main"
  /\b(flats?|door|plot|apt|apartments?|floor)\b/,
  /\b(house|h)\s*\.?\s*no\b/, // "House no", "H.No"
  /#\s*\d|\bno\s*\.?\s*\d/, // "#42", "No. 7"
  /^\s*\d+[a-z]?\s*[,/]/, // starts with a door number
  /\d+\s*\/\s*\d+/, // "12/3"
];

export function areaLabelTooExact(label: string): boolean {
  const text = label.toLowerCase();
  if (/\d{6,}/.test(text.replace(/[\s.-]/g, ""))) return true; // PIN code or phone number
  return ADDRESS_PATTERNS.some((p) => p.test(text));
}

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
  /** Typed by the client: house or flat number, floor, landmark. Optional when the pin has an address. */
  address: string;
  /** Looked up from the map pin; "" when the phone couldn't. */
  mapAddress: string;
}

/** A new, empty form. */
export const emptyPostJob: PostJobForm = {
  category: null,
  title: "",
  description: "",
  pay: "",
  payUnit: "fixed",
  payNote: "",
  slots: "1",
  dayOffset: 0,
  startTime: "",
  hours: "4",
  areaLabel: "",
  address: "",
  mapAddress: "",
};

/** The days a gig can start on. */
export const POST_DAYS: { offset: number; label: StringKey }[] = [
  { offset: 0, label: "day.today" },
  { offset: 1, label: "day.tomorrow" },
  { offset: 2, label: "day.after" },
];

export type PostJobErrors = Partial<Record<keyof PostJobForm | "pin", string>>;

// Server limits (backend jobs/api/router.py PostJobBody).
export const MIN_PAY_RUPEES = 50;
export const MAX_PAY_RUPEES = 100_000;
export const MAX_SLOTS = 20;
const MIN_ADDRESS = 5;
const MAX_ADDRESS = 300;

/** The private address: what the client typed, then the address of the map pin. */
export function fullAddress(form: Pick<PostJobForm, "address" | "mapAddress">): string {
  return [form.address.trim(), form.mapAddress.trim()].filter(Boolean).join(", ").slice(0, MAX_ADDRESS);
}

export function startIso(form: PostJobForm, now: Date): string | null {
  const start = parseHhMm(form.startTime);
  if (!start) return null;
  return istIso(istDateKey(form.dayOffset, now), start.h, start.m);
}

export function validatePostJob(form: PostJobForm, pin: Coords | null, now: Date = new Date()): PostJobErrors {
  const e: PostJobErrors = {};
  if (!form.category) e.category = translate("v.category");
  if (form.title.trim().length < 5) e.title = translate("v.title");
  if (form.description.trim().length < 10) e.description = translate("v.description");
  const pay = Number(form.pay);
  if (!form.pay.trim() || !Number.isFinite(pay) || pay < MIN_PAY_RUPEES) e.pay = translate("v.payMin", { min: MIN_PAY_RUPEES });
  else if (pay > MAX_PAY_RUPEES) e.pay = translate("v.payMax", { max: MAX_PAY_RUPEES.toLocaleString("en-IN") });
  if (form.payNote.trim().length > 80) e.payNote = translate("v.payNote");
  const slots = Number(form.slots);
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) e.slots = translate("v.slots", { max: MAX_SLOTS });
  const iso = startIso(form, now);
  if (!iso) e.startTime = translate("v.startTime");
  else if (new Date(iso).getTime() < now.getTime()) e.startTime = translate("v.startPassed");
  const h = Number(form.hours);
  if (!form.hours.trim() || !Number.isFinite(h) || h <= 0 || h > 24) e.hours = translate("v.hours");
  if (form.areaLabel.trim().length < 2) e.areaLabel = translate("v.area");
  else if (areaLabelTooExact(form.areaLabel)) e.areaLabel = translate("v.areaExact");
  if (fullAddress(form).length < MIN_ADDRESS) e.address = translate("v.address");
  if (!pin) e.pin = translate("v.pin");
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
    address: fullAddress(form),
  };
}

/** Job status -> words and badge tone, for "My posts" and the success screen. */
type StatusTone = "teal" | "amber" | "neutral" | "coral";
export const JOB_STATUS: Record<string, { key: StringKey; tone: StatusTone }> = {
  open: { key: "jobStatus.open", tone: "teal" },
  filled: { key: "jobStatus.filled", tone: "amber" },
  in_progress: { key: "jobStatus.in_progress", tone: "amber" },
  completed: { key: "jobStatus.completed", tone: "neutral" },
  cancelled: { key: "jobStatus.cancelled", tone: "coral" },
  expired: { key: "jobStatus.expired", tone: "neutral" },
};

/**
 * Words in the app's language (read at call time, so a language switch re-labels). With the start
 * time, a full gig that has begun reads "In progress": the server keeps it "filled" until it is done.
 */
export function jobStatusInfo(status: string, startsAt?: string, now = new Date()): { label: string; tone: StatusTone } {
  const begun = status === "filled" && !!startsAt && now.getTime() >= Date.parse(startsAt);
  const s = JOB_STATUS[begun ? "in_progress" : status];
  return s ? { label: translate(s.key), tone: s.tone } : { label: status.replace(/_/g, " "), tone: "neutral" };
}

export type MyPostsFilter = "active" | "past" | "all";
const ACTIVE = new Set(["open", "filled", "in_progress"]);

export function filterMyPosts<T extends { status: string }>(jobs: T[], filter: MyPostsFilter): T[] {
  if (filter === "all") return jobs;
  return jobs.filter((j) => ACTIVE.has(j.status) === (filter === "active"));
}

/** The bits of `GET /v1/me/jobs` the client's home uses (pending/unlocked/area added for U2). */
export interface MyGigSummary {
  job_id: string;
  title: string;
  status: string;
  starts_at: string;
  pending?: number;
  interested: number;
}

/**
 * "Needs your decision" (U2, 11 Dec 2026): open gigs with applicants still waiting for accept /
 * decline, most waiting first, then the one that starts soonest. `top` gets the card; `more` is
 * how many other gigs also wait. Filled or finished gigs never ask for a decision.
 */
export function needsDecision<T extends MyGigSummary>(jobs: T[]): { top: T | null; more: number } {
  const waiting = jobs
    .filter((j) => j.status === "open" && (j.pending ?? 0) > 0)
    .sort((a, b) => (b.pending ?? 0) - (a.pending ?? 0) || a.starts_at.localeCompare(b.starts_at));
  return { top: waiting[0] ?? null, more: Math.max(waiting.length - 1, 0) };
}

/**
 * U4 (11 Dec 2026): the post form in three steps. Each step checks only its own fields with
 * the same `validatePostJob` rules, so the steps can't drift from the final check. Step 3 is
 * the review and has no fields of its own.
 */
export const POST_STEPS = 3;
const STEP_FIELDS: (keyof PostJobErrors)[][] = [
  ["category", "title", "description", "pay", "payUnit", "payNote", "slots"],
  ["dayOffset", "startTime", "hours", "pin", "areaLabel", "address"],
  [],
];

/** The errors that belong to one step (1-based). */
export function stepErrors(errors: PostJobErrors, step: number): PostJobErrors {
  const fields = STEP_FIELDS[step - 1] ?? [];
  return Object.fromEntries(Object.entries(errors).filter(([k]) => fields.includes(k as keyof PostJobErrors)));
}

/** The first step (1-based) that has an error, or null when the whole form is fine. */
export function firstStepWithError(errors: PostJobErrors): number | null {
  for (let s = 1; s <= POST_STEPS; s++) if (Object.keys(stepErrors(errors, s)).length) return s;
  return null;
}

/** People needed: a whole number 1..MAX_SLOTS; 1 if the text is junk. */
export function parseCount(slots: string): number {
  const n = Number(slots);
  return Number.isInteger(n) ? Math.min(MAX_SLOTS, Math.max(1, n)) : 1;
}

/** One more or one fewer. */
export function stepSlots(slots: string, by: 1 | -1): string {
  return String(parseCount(String(parseCount(slots) + by)));
}
