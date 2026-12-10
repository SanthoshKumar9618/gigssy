import type { BadgeTone } from "../ui";
import { translate as tr } from "../i18n";

/**
 * Police verification (F4.3). Manual in v1: the person uploads a police clearance certificate,
 * a reviewer checks it and sets how long it is valid. Gigs in flagged categories (tuition,
 * home help ...) need it; when it expires the apply gate asks for a new one.
 */
export interface PoliceCheck {
  check_id: string | null;
  status: string; // none | requested | in_review | cleared | rejected | expired
  valid_until?: string | null; // "2027-06-30"
}

export const EXPIRY_WARNING_DAYS = 30;

export interface PoliceView {
  badge: string;
  tone: BadgeTone;
  title: string;
  message: string;
  /** Upload allowed now (the server refuses a second open request). */
  canUpload: boolean;
  uploadLabel: string;
}

/** Whole days from `today` to `until` (both "YYYY-MM-DD", read as dates, not times). */
export function daysUntil(until: string, today: string): number {
  const ms = Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** "2027-06-30" -> "30 Jun 2027". */
export function formatDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function policeView(check: PoliceCheck, today: string): PoliceView {
  switch (check.status) {
    case "requested":
    case "in_review":
      return {
        badge: tr("police.inReview"),
        tone: "amber",
        title: tr("police.checkingTitle"),
        message: tr("police.checkingBody"),
        canUpload: false,
        uploadLabel: "",
      };
    case "cleared": {
      const until = check.valid_until ?? null;
      const left = until ? daysUntil(until, today) : null;
      const soon = left !== null && left <= EXPIRY_WARNING_DAYS;
      return {
        badge: tr("applicant.policeVerified"),
        tone: "teal",
        title: until ? tr("police.verifiedUntil", { day: formatDay(until) }) : tr("kyc.verified"),
        message: !soon
          ? tr("police.canApply")
          : left === 1
            ? tr("police.expiresIn1")
            : tr("police.expiresIn", { days: Math.max(left!, 0) }),
        canUpload: soon,
        uploadLabel: tr("police.uploadNew"),
      };
    }
    case "rejected":
      return {
        badge: tr("kyc.notAccepted"),
        tone: "coral",
        title: tr("police.rejectedTitle"),
        message: tr("police.rejectedBody"),
        canUpload: true,
        uploadLabel: tr("police.uploadAgain"),
      };
    case "expired":
      return {
        badge: tr("track.expired"),
        tone: "coral",
        title: tr("gate.policeExpiredTitle"),
        message: tr("police.expiredBody"),
        canUpload: true,
        uploadLabel: tr("police.uploadNew"),
      };
    default:
      return {
        badge: tr("police.notStarted"),
        tone: "neutral",
        title: tr("gate.policeAction"),
        message: tr("police.startBody"),
        canUpload: true,
        uploadLabel: tr("police.upload"),
      };
  }
}

/**
 * The status the apply gate should use. The profile badge only changes when a reviewer
 * decides, so a fresh request still shows "none" there; an open request means "in review".
 */
export function effectivePoliceStatus(badge: string, check: PoliceCheck | undefined): string {
  if (check && (check.status === "requested" || check.status === "in_review")) return "in_review";
  return badge;
}

/** Today in India as "YYYY-MM-DD" (expiry dates are Indian calendar days). */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
