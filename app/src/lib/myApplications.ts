/**
 * The freelancer's applications tracker: what each application means right now.
 * The server has no "expired" application status; an application whose gig expired or was
 * cancelled is shown as such from `job_status`, so the person isn't left "waiting" forever.
 */
import { translate as tr } from "../i18n";

type Tone = "teal" | "amber" | "neutral" | "coral";

export interface TrackerView {
  label: string;
  tone: Tone;
  hint: string | null;
  active: boolean;
  canWithdraw: boolean;
  canUnlock: boolean;
}

const LIVE_JOB = new Set(["open", "filled", "in_progress"]);

/** Accepted and waiting for the person to unlock the contact: the number on the Applied tab. */
export function waitingForMe(apps: { status: string; job_status: string }[] | undefined): number | undefined {
  return apps?.filter((a) => trackerView(a).canUnlock).length || undefined;
}

export function trackerView(app: { status: string; job_status: string }): TrackerView {
  const waiting = app.status === "pending" || app.status === "accepted";
  if (waiting && app.job_status === "expired") {
    return { label: tr("track.expired"), tone: "neutral", hint: tr("track.expiredHint"), active: false, canWithdraw: false, canUnlock: false };
  }
  if (waiting && app.job_status === "cancelled") {
    return { label: tr("track.gigCancelled"), tone: "neutral", hint: tr("track.gigCancelledHint"), active: false, canWithdraw: false, canUnlock: false };
  }
  const live = LIVE_JOB.has(app.job_status);
  switch (app.status) {
    case "pending":
      return { label: tr("track.applied"), tone: "amber", hint: tr("track.appliedHint"), active: true, canWithdraw: live, canUnlock: false };
    case "accepted":
      return {
        label: tr("track.accepted"),
        tone: "teal",
        hint: tr("track.acceptedHint"),
        active: true,
        canWithdraw: live,
        canUnlock: live,
      };
    case "unlocked":
      return { label: tr("track.unlocked"), tone: "teal", hint: tr("track.unlockedHint"), active: live, canWithdraw: false, canUnlock: false };
    case "completed":
      return { label: tr("track.completed"), tone: "teal", hint: null, active: false, canWithdraw: false, canUnlock: false };
    case "declined":
      return { label: tr("track.declined"), tone: "neutral", hint: tr("track.declinedHint"), active: false, canWithdraw: false, canUnlock: false };
    case "withdrawn":
      return { label: tr("track.withdrawn"), tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
    case "no_show":
      return { label: tr("track.noShow"), tone: "coral", hint: tr("track.noShowHint"), active: false, canWithdraw: false, canUnlock: false };
    case "cancelled":
      return { label: tr("track.cancelled"), tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
    default:
      return { label: app.status.replace(/_/g, " "), tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
  }
}
