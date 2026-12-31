/** Pure helpers for messages, announcements and the "needs a decision" list (A9, A10). */
import { ApiError } from "../../api/client";
import type { Announcement, Decision } from "../../api/types";
import { KIND_LABEL } from "../disputes/logic";
import { label, type Tone } from "../users/logic";

export const TITLE_MAX = 80;
export const BODY_MAX = 600;
export const PER_DAY = 2; // the server's limit

export const textValid = (title: string, body: string) => title.trim().length >= 3 && body.trim().length >= 10;

export function describeError(err: unknown): string {
  if (err instanceof ApiError) return [403, 409].includes(err.status) ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

export const ROLES = { freelancer: "workers", client: "clients" } as const;

/** "Workers in Bengaluru", "Everyone in every city". */
export function audienceText(role: Announcement["role"], city: string | null): string {
  const who = role ? ROLES[role] : "everyone";
  return `${who[0].toUpperCase()}${who.slice(1)} in ${city ?? "every city"}`;
}

export const STATUS: Record<Announcement["status"], { label: string; tone: Tone }> = {
  requested: { label: "waits for a second admin", tone: "amber" },
  sending: { label: "being sent", tone: "amber" },
  sent: { label: "sent", tone: "teal" },
  rejected: { label: "rejected", tone: "ink" },
  stopped: { label: "stopped", tone: "coral" },
};

export const QUEUE: Record<Decision["queue"], string> = {
  kyc: "ID check",
  report: "Report",
  case: "Case",
  refund: "Refund",
  refund_failed: "Failed refund",
  contact: "Phone or email change",
  announcement: "Announcement",
};

/** Where it is decided; narrowed to the person where the page can do that. */
export function decideAt(d: Pick<Decision, "queue" | "person_id">): string {
  const user = d.person_id ? `user=${encodeURIComponent(d.person_id)}` : "";
  switch (d.queue) {
    case "kyc":
      return "/admin/kyc";
    case "report":
      return `/admin/reports?${user}`;
    case "case":
      return `/admin/disputes?${user}`;
    case "refund":
      return "/admin/payments?status=requested";
    case "refund_failed":
      return "/admin/payments?status=failed";
    case "contact":
      return "/admin/contact-changes";
    case "announcement":
      return "/admin/announcements";
  }
}

export function aboutText(d: Pick<Decision, "queue" | "about">): string {
  if (!d.about) return "";
  if (d.queue === "case") return KIND_LABEL[d.about as keyof typeof KIND_LABEL] ?? label(d.about);
  return d.queue === "announcement" ? d.about : label(d.about);
}

export function waited(since: string | null, now = Date.now()): string {
  if (!since) return "";
  const min = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (min < 60) return `${min} min`;
  return min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`;
}

/** Whether this member of staff may decide it: not what they asked for, nor what is about them. */
export const canDecide = (d: Pick<Decision, "asked_by" | "person_id">, myId: string) => d.asked_by !== myId && d.person_id !== myId;
