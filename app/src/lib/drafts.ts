import type { Schemas } from "../api/types";
import type { Coords } from "./location";
import { emptyPostJob, parseCount, type PayUnit, type PostJobErrors, type PostJobForm, startIso, validatePostJob } from "./postJob";
import { istDateKey } from "./time";

export type Draft = Schemas["DraftOut"];
type DraftForm = Schemas["DraftForm"];
type Job = Schemas["JobDetailOut"];

const DAY_MS = 86_400_000;
const MAX_DAY = 2; // Today, Tomorrow, Day after

/** Worth saving: something was chosen or typed. */
export const hasContent = (f: PostJobForm): boolean =>
  f.category != null || [f.title, f.description, f.pay, f.payNote].some((x) => x.trim() !== "");

/** The form as the server keeps it. The day is saved as a date: "tomorrow" means something else tomorrow. */
export function draftBody(step: number, form: PostJobForm, pin: Coords | null, now: Date = new Date(), invite: string[] = []) {
  const f: DraftForm = {
    category_code: form.category,
    title: form.title,
    description: form.description,
    pay: form.pay.slice(0, 12),
    pay_unit: form.payUnit,
    pay_note: form.payNote,
    slots: parseCount(form.slots),
    day: istDateKey(form.dayOffset, now),
    start_time: form.startTime,
    hours: form.hours.slice(0, 5),
    lat: pin?.lat ?? null,
    lng: pin?.lng ?? null,
    area_label: form.areaLabel.slice(0, 60),
    address: form.address,
    map_address: form.mapAddress.slice(0, 300),
    ...(invite.length > 0 ? { invite } : {}),
  };
  return { step, form: f };
}

/** Days from today (India) to "2026-12-24". */
const daysFromToday = (day: string, now: Date) =>
  Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${istDateKey(0, now)}T00:00:00Z`)) / DAY_MS);

/** Back into the form. A day that is over becomes today with no time, so the form asks again. */
export function formFromDraft(d: DraftForm, now: Date = new Date()): PostJobForm {
  const offset = d.day ? daysFromToday(d.day, now) : 0;
  const usable = offset >= 0 && offset <= MAX_DAY;
  return {
    ...emptyPostJob,
    category: d.category_code ?? null,
    title: d.title ?? "",
    description: d.description ?? "",
    pay: d.pay ?? "",
    payUnit: d.pay_unit ?? "fixed",
    payNote: d.pay_note ?? "",
    slots: String(d.slots ?? 1),
    dayOffset: usable ? offset : 0,
    startTime: usable ? (d.start_time ?? "") : "",
    hours: d.hours || emptyPostJob.hours,
    areaLabel: d.area_label ?? "",
    address: d.address ?? "",
    mapAddress: d.map_address ?? "",
  };
}

export const draftPin = (d: DraftForm): Coords | null =>
  d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;

// ---------------------------------------------------------------- editing a posted gig

/** The part of the post form that can change after posting. */
export function formFromJob(j: Job, now: Date = new Date()): PostJobForm {
  const starts = new Date(j.starts_at);
  const ist = new Date(starts.getTime() + 330 * 60_000).toISOString();
  return {
    ...emptyPostJob,
    category: j.category,
    title: j.title,
    description: j.description,
    pay: String(j.pay_paise / 100),
    slots: String(j.slots),
    dayOffset: daysFromToday(istDateKey(0, starts), now),
    startTime: ist.slice(11, 16),
    hours: String((Date.parse(j.ends_at) - starts.getTime()) / 3_600_000),
  };
}

// ---------------------------------------------------------------- posting a gig again

const ENDED = ["completed", "expired", "cancelled"];

/** Over, and not hidden by staff: a gig that broke the rules isn't offered again. */
export const canPostAgain = (j: { status: string; hidden?: boolean | null }): boolean => ENDED.includes(j.status) && !j.hidden;

export const postAgainHref = (jobId: string): string => `/jobs/new?again=${jobId}`;

/**
 * A new form filled in from an old gig, all but the day and time: those are always asked. The gig
 * keeps its address as one text, so it goes where the pin's address goes, and moving the pin
 * replaces it.
 */
export function formFromOldGig(j: Job): PostJobForm {
  return {
    ...formFromJob(j),
    payUnit: j.pay_unit as PayUnit,
    payNote: j.pay_note ?? "",
    dayOffset: 0,
    startTime: "",
    areaLabel: j.area_label,
    mapAddress: j.address ?? "",
  };
}

const EDITABLE: (keyof PostJobErrors)[] = ["title", "description", "pay", "slots", "startTime", "hours"];

/** The same checks as when posting, for the fields this page has. */
export function editErrors(form: PostJobForm, now: Date = new Date()): PostJobErrors {
  const all = validatePostJob(form, null, now);
  return Object.fromEntries(EDITABLE.filter((k) => all[k]).map((k) => [k, all[k]]));
}

const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);

/** Only what is different from the gig; null when nothing is. Call after editErrors found nothing. */
export function editBody(form: PostJobForm, j: Job, now: Date = new Date()): Schemas["EditJobBody"] | null {
  const body: Schemas["EditJobBody"] = {};
  if (form.title.trim() !== j.title) body.title = form.title.trim();
  if (form.description.trim() !== j.description) body.description = form.description.trim();
  const paise = Math.round(Number(form.pay) * 100);
  if (paise !== j.pay_paise) body.pay_amount_paise = paise;
  if (Number(form.slots) !== j.slots) body.slots = Number(form.slots);
  const starts = startIso(form, now)!;
  const ends = new Date(Date.parse(starts) + Number(form.hours) * 3_600_000).toISOString();
  if (minute(starts) !== minute(j.starts_at) || minute(ends) !== minute(j.ends_at)) {
    body.starts_at = starts;
    body.ends_at = ends;
  }
  return Object.keys(body).length > 0 ? body : null;
}
