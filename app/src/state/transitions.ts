/**
 * State machine transition tables mirrored identically from Python (gigssy.modules.jobs.domain)
 * and Postgres (jobs.enforce_job_transition) — doc 5 p.5.
 */
export type JobStatus =
  | "open"
  | "filled"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired";

export type ApplicationStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "withdrawn"
  | "unlocked"
  | "completed"
  | "no_show"
  | "cancelled";

export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  open: ["filled", "cancelled", "expired", "in_progress"],
  filled: ["open", "in_progress", "cancelled"],
  in_progress: ["completed", "cancelled", "expired"],
  completed: ["in_progress"], // only by staff (A6)
  cancelled: [],
  expired: [],
};

export const APPLICATION_TRANSITIONS: Record<
  ApplicationStatus,
  readonly ApplicationStatus[]
> = {
  pending: ["accepted", "declined", "withdrawn", "cancelled"],
  accepted: ["unlocked", "withdrawn", "cancelled"],
  unlocked: ["completed", "no_show", "withdrawn", "cancelled"], // BR-13
  declined: [],
  withdrawn: [],
  completed: [],
  no_show: [],
  cancelled: [],
};

export function canGoToJobStatus(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function canGoToApplicationStatus(
  from: ApplicationStatus,
  to: ApplicationStatus
): boolean {
  return APPLICATION_TRANSITIONS[from].includes(to);
}
