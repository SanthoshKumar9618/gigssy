import type { QueryClient } from "@tanstack/react-query";
import type { Schemas } from "../api/types";

/**
 * Report and block (F4.2). The server decides what happens to a report and never tells the
 * reporter (so nobody can learn how to game it). A block works BOTH ways: neither person sees
 * the other's gigs, applications or chats, and they can't apply or message each other.
 */
export type ReportReason = Schemas["ReportReason"];

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: "harassment", label: "Harassment or abuse" },
  { value: "unsafe", label: "Made me feel unsafe" },
  { value: "fraud", label: "Scam or fraud" },
  { value: "fee_bypass", label: "Asked to pay outside Gigssy" },
  { value: "fake_profile", label: "Fake profile" },
  { value: "no_show", label: "Didn't show up" },
  { value: "other", label: "Something else" },
];

export const DETAILS_MAX = 1000;

/** Reason required; details optional but required for "other"; at most 1000 characters. */
export function reportProblem(reason: ReportReason | null, details: string): string | null {
  if (!reason) return "Choose what happened.";
  const n = details.trim().length;
  if (reason === "other" && n < 5) return "Tell us briefly what happened.";
  if (n > DETAILS_MAX) return `Keep it under ${DETAILS_MAX} characters.`;
  return null;
}

/** After a block or unblock, every list that could show this person must be fetched again. */
export function refreshAfterBlock(queryClient: Pick<QueryClient, "invalidateQueries">): void {
  for (const key of [["feed"], ["conversations"], ["job"], ["me", "jobs"], ["me", "applications"], ["blocks"]]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

/** Route to the report screen, with what it needs to say who and which gig. */
export function reportHref(userId: string, name: string | null | undefined, jobId?: string | null): string {
  const q = new URLSearchParams({ name: name ?? "" });
  if (jobId) q.set("jobId", jobId);
  return `/report/${userId}?${q.toString()}`;
}
