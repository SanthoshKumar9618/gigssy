import { ApiError } from "../api/errors";

/**
 * Finishing a gig (F4.1): the client marks it done or marks a worker as a no-show, then both
 * sides rate each other. The server holds every rule; these helpers only decide what to SHOW.
 */

export const NO_SHOW_AFTER_MIN = 30; // BR-14: start time + 30 minutes
export const RATING_WINDOW_HOURS = 72; // BR-16

/** The client can mark done once someone is on the gig (server: open/filled -> in progress -> completed). */
export function canMarkDone(job: { status: string; filled_slots: number }): boolean {
  if (job.status === "filled" || job.status === "in_progress") return true;
  return job.status === "open" && job.filled_slots > 0;
}

/** When the "Didn't show up" button may be used (BR-14). */
export function noShowOpensAt(startsAtIso: string): Date {
  return new Date(new Date(startsAtIso).getTime() + NO_SHOW_AFTER_MIN * 60_000);
}

export type NoShowState = { kind: "hidden" } | { kind: "later"; at: Date } | { kind: "allowed" };

/** Only for a worker who was accepted (paid or not) on a gig that hasn't ended or been cancelled. */
export function noShowState(appStatus: string, jobStatus: string, startsAtIso: string, now: Date): NoShowState {
  const onGig = appStatus === "accepted" || appStatus === "unlocked";
  const jobLive = jobStatus === "filled" || jobStatus === "in_progress" || jobStatus === "open";
  if (!onGig || !jobLive) return { kind: "hidden" };
  const at = noShowOpensAt(startsAtIso);
  return now < at ? { kind: "later", at } : { kind: "allowed" };
}

export const STAR_LABELS = ["", "Poor", "Below average", "Okay", "Good", "Excellent"] as const;
export const COMMENT_MAX = 500;

/** Stars 1..5 and comment <= 500 (same as the server). Message or null. */
export function ratingProblem(stars: number, comment: string): string | null {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return "Tap the stars to choose 1 to 5.";
  if (comment.trim().length > COMMENT_MAX) return `Keep the comment under ${COMMENT_MAX} characters.`;
  return null;
}

/**
 * What to tell the person when a rating is refused. "done" = treat as rated (someone already
 * has it, e.g. a double tap or another phone), so the card can disappear.
 */
export function ratingErrorMessage(err: unknown): { text: string; done: boolean } {
  if (err instanceof ApiError) {
    if (err.code === "ALREADY_RATED") return { text: "You already rated this person for this gig.", done: true };
    if (err.code === "NOT_RATEABLE") return { text: "Ratings open once the client marks the gig done.", done: false };
    if (err.status === 409) return { text: `The ${RATING_WINDOW_HOURS}-hour rating window has closed.`, done: true };
  }
  return { text: "Couldn't send your rating. Check your connection and try again.", done: false };
}

/** Who you are rating: the client (for a worker) or a worker by name (for the client). */
export function rateeName(
  rateeId: string,
  job: { client_id: string; client_name: string | null },
  applicants: { freelancer_id: string; display_name: string | null }[] | undefined,
): string {
  if (rateeId === job.client_id) return job.client_name ?? "The client";
  return applicants?.find((a) => a.freelancer_id === rateeId)?.display_name ?? "Your worker";
}
