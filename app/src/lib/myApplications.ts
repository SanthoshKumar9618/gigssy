/**
 * The freelancer's applications tracker: what each application means right now.
 * The server has no "expired" application status; an application whose gig expired or was
 * cancelled is shown as such from `job_status`, so the person isn't left "waiting" forever.
 */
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

export function trackerView(app: { status: string; job_status: string }): TrackerView {
  const waiting = app.status === "pending" || app.status === "accepted";
  if (waiting && app.job_status === "expired") {
    return { label: "Expired", tone: "neutral", hint: "The gig's time passed before it went ahead.", active: false, canWithdraw: false, canUnlock: false };
  }
  if (waiting && app.job_status === "cancelled") {
    return { label: "Gig cancelled", tone: "neutral", hint: "The client cancelled this gig.", active: false, canWithdraw: false, canUnlock: false };
  }
  const live = LIVE_JOB.has(app.job_status);
  switch (app.status) {
    case "pending":
      return { label: "Applied", tone: "amber", hint: "Waiting for the client to decide.", active: true, canWithdraw: live, canUnlock: false };
    case "accepted":
      return {
        label: "Accepted",
        tone: "teal",
        hint: "Unlock the contact to see the address and chat.",
        active: true,
        canWithdraw: live,
        canUnlock: live,
      };
    case "unlocked":
      return { label: "Unlocked", tone: "teal", hint: "See the address and chat in the gig.", active: live, canWithdraw: false, canUnlock: false };
    case "completed":
      return { label: "Completed", tone: "teal", hint: null, active: false, canWithdraw: false, canUnlock: false };
    case "declined":
      return { label: "Declined", tone: "neutral", hint: "The client picked someone else.", active: false, canWithdraw: false, canUnlock: false };
    case "withdrawn":
      return { label: "Withdrawn", tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
    case "no_show":
      return { label: "No-show", tone: "coral", hint: "The client marked you as not arriving.", active: false, canWithdraw: false, canUnlock: false };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
    default:
      return { label: app.status.replace(/_/g, " "), tone: "neutral", hint: null, active: false, canWithdraw: false, canUnlock: false };
  }
}
