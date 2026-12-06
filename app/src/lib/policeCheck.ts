import type { BadgeTone } from "../ui";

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
        badge: "In review",
        tone: "amber",
        title: "We're checking your certificate",
        message: "This usually takes up to 2 working days. We'll send you a notification when it's done.",
        canUpload: false,
        uploadLabel: "",
      };
    case "cleared": {
      const until = check.valid_until ?? null;
      const left = until ? daysUntil(until, today) : null;
      const soon = left !== null && left <= EXPIRY_WARNING_DAYS;
      return {
        badge: "Police verified",
        tone: "teal",
        title: until ? `Verified until ${formatDay(until)}` : "Verified",
        message: soon
          ? `It expires in ${Math.max(left!, 0)} day${left === 1 ? "" : "s"}. Upload a new certificate now so you can keep applying.`
          : "You can apply to gigs that need a police verification.",
        canUpload: soon,
        uploadLabel: "Upload a new certificate",
      };
    }
    case "rejected":
      return {
        badge: "Not accepted",
        tone: "coral",
        title: "We couldn't accept that certificate",
        message:
          "Common reasons: the photo was blurred or cut off, the name didn't match your ID, or it was too old. Please upload a clear photo of a recent certificate.",
        canUpload: true,
        uploadLabel: "Upload again",
      };
    case "expired":
      return {
        badge: "Expired",
        tone: "coral",
        title: "Your police verification has expired",
        message: "Upload a new certificate to apply to gigs that need one again.",
        canUpload: true,
        uploadLabel: "Upload a new certificate",
      };
    default:
      return {
        badge: "Not started",
        tone: "neutral",
        title: "Get police verified",
        message:
          "Some gigs (like tuition or home help) need a police clearance certificate. Get one from your local police station or the state police's online service, then upload a clear photo of it here.",
        canUpload: true,
        uploadLabel: "Upload certificate",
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
