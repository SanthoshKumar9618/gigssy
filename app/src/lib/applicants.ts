/**
 * The client's side of applications: status words, slot maths and cancel reasons.
 * Plain functions so they're unit-tested without rendering the job screen.
 */
type Tone = "teal" | "amber" | "neutral" | "coral";

export const APPLICATION_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waiting for you", tone: "amber" },
  accepted: { label: "Accepted", tone: "teal" },
  unlocked: { label: "Accepted · unlocked", tone: "teal" },
  declined: { label: "Declined", tone: "neutral" },
  withdrawn: { label: "Withdrew", tone: "neutral" },
  completed: { label: "Completed", tone: "teal" },
  no_show: { label: "No-show", tone: "coral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export function applicationStatusInfo(status: string): { label: string; tone: Tone } {
  return APPLICATION_STATUS[status] ?? { label: status.replace(/_/g, " "), tone: "neutral" };
}

/** Pending first (they need a decision), then accepted, then the rest; oldest first in each. */
const ORDER: Record<string, number> = { pending: 0, accepted: 1, unlocked: 1, completed: 2 };
export function sortApplicants<T extends { status: string; applied_at: string }>(list: T[]): T[] {
  return [...list].sort(
    (a, b) => (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3) || a.applied_at.localeCompare(b.applied_at),
  );
}

export function slotsLeft(job: { slots: number; filled_slots: number }): number {
  return Math.max(0, job.slots - job.filled_slots);
}

export function slotsSummary(job: { slots: number; filled_slots: number }): string {
  const left = slotsLeft(job);
  return `${job.filled_slots} of ${job.slots} filled · ${left === 0 ? "all slots taken" : `${left} left`}`;
}

/** The client can still accept only while the gig is open and a slot is free. */
export function canAccept(job: { status: string; slots: number; filled_slots: number }): boolean {
  return job.status === "open" && slotsLeft(job) > 0;
}

// Sent as `reason` (server max 60 characters) and shown in the admin Jobs page.
export const CANCEL_REASONS = [
  { code: "plans_changed", label: "My plans changed" },
  { code: "found_someone_else", label: "Found someone outside Gigssy" },
  { code: "wrong_details", label: "I posted wrong details" },
  { code: "no_suitable_applicants", label: "No suitable applicants" },
  { code: "other", label: "Other reason" },
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number]["code"];
