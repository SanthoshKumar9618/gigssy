import type { QueryClient } from "@tanstack/react-query";
import type { Schemas } from "../api/types";
import { translate as tr } from "../i18n";

/**
 * Report and block (F4.2). The server decides what happens to a report and never tells the
 * reporter (so nobody can learn how to game it). A block works BOTH ways: neither person sees
 * the other's gigs, applications or chats, and they can't apply or message each other.
 */
export type ReportReason = Schemas["ReportReason"];

/** The reasons in screen order; words come from `report.<value>` in the app's language. */
export const REPORT_REASONS: ReportReason[] = ["harassment", "unsafe", "fraud", "fee_bypass", "fake_profile", "no_show", "other"];

export const DETAILS_MAX = 1000;

/** Reason required; details optional but required for "other"; at most 1000 characters. */
export function reportProblem(reason: ReportReason | null, details: string): string | null {
  if (!reason) return tr("report.chooseReason");
  const n = details.trim().length;
  if (reason === "other" && n < 5) return tr("report.tellBriefly");
  if (n > DETAILS_MAX) return tr("report.tooLong", { max: DETAILS_MAX });
  return null;
}

/** After a block or unblock, every list that could show this person must be fetched again. */
export function refreshAfterBlock(queryClient: Pick<QueryClient, "invalidateQueries">): void {
  for (const key of [["feed"], ["conversations"], ["job"], ["me", "jobs"], ["me", "applications"], ["blocks"]]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

/** Someone's public page. `jobId` goes on to a report made from there. */
export function personHref(userId: string, jobId?: string | null): string {
  return `/people/${userId}${jobId ? `?${new URLSearchParams({ jobId }).toString()}` : ""}`;
}

/** Route to the report screen, with what it needs to say who and which gig. */
export function reportHref(userId: string, name: string | null | undefined, jobId?: string | null): string {
  const q = new URLSearchParams({ name: name ?? "" });
  if (jobId) q.set("jobId", jobId);
  return `/report/${userId}?${q.toString()}`;
}
