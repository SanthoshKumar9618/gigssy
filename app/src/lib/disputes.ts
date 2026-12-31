import type { Schemas } from "../api/types";
import type { StringKey } from "../i18n";
import { translate as tr } from "../i18n";

export type Dispute = Schemas["DisputeOut"];
export type DisputeKind = Schemas["DisputeKind"];

export const MESSAGE_MAX = 1000;
export const MESSAGE_MIN = 10; // for the first message only; a reply can be one word

/** The number a person can quote; staff see the same one. */
export const caseNumber = (d: { case_no: number }) => `GIG-${d.case_no}`;

/** Asking for a fee back or for pay only makes sense for the worker; the server refuses it too. */
export function kindsFor(isClient: boolean): DisputeKind[] {
  return isClient ? ["no_show", "gig_different", "other"] : ["unlock_refund", "not_paid", "no_show", "gig_different", "other"];
}

/** Questions that aren't about a gig (A2). Anyone may ask them, also while suspended. */
export const ACCOUNT_KINDS = ["appeal", "id_check", "payment", "account", "app"] as const satisfies readonly DisputeKind[];

/** Where a new case like this one starts. */
export const newCasePath = (d: Pick<Dispute, "job_id" | "kind">) =>
  d.job_id ? `/help/new?jobId=${d.job_id}` : `/help/account?kind=${d.kind}`;

export const kindLabel = (kind: DisputeKind): StringKey => `case.kind.${kind}`;

/** Statuses of people the client accepted. "cancelled" also covers people who were never accepted: the server decides. */
const ON_THE_GIG = new Set(["accepted", "unlocked", "completed", "no_show", "cancelled"]);
export const mayHaveCase = (applicationStatus: string | null | undefined) => ON_THE_GIG.has(applicationStatus ?? "");

/** What the badge says, from the person's side: whose turn it is, or what was decided. */
export function caseState(d: Pick<Dispute, "status" | "outcome" | "in_review">): {
  label: StringKey;
  tone: "amber" | "teal" | "coral" | "neutral";
} {
  if (d.status === "resolved") {
    return d.outcome === "upheld" ? { label: "case.upheld", tone: "teal" } : { label: "case.rejected", tone: "neutral" };
  }
  if (d.status === "waiting") return { label: "case.yourTurn", tone: "coral" };
  return { label: d.in_review ? "case.inReview" : "case.received", tone: "amber" };
}

/** Steps done: 1 opened, 2 in review, 3 decided. */
export function caseStep(d: Pick<Dispute, "status" | "in_review">): 1 | 2 | 3 {
  if (d.status === "resolved") return 3;
  return d.in_review ? 2 : 1;
}

/** Null when it can be sent, else what to fix. */
export function newCaseProblem(kind: DisputeKind | null, message: string): string | null {
  if (!kind) return tr("report.chooseReason");
  if (message.trim().length < MESSAGE_MIN) return tr("newcase.tellMore");
  return null;
}

export const HELP_TOPICS = ["pay", "unlock", "safety", "account"] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

export interface HelpAnswer {
  id: string;
  topic: HelpTopic;
  q: string;
  a: string;
}

/** Every answer describes what the app really does today; change them together with the feature. */
export function helpAnswers(): HelpAnswer[] {
  return HELP_TOPICS.flatMap((topic) =>
    ([1, 2] as const).map((n) => ({
      id: `${topic}${n}`,
      topic,
      q: tr(`help.${topic}${n}q`),
      a: tr(`help.${topic}${n}a`),
    })),
  );
}

/** Every word of the search must be in the question or the answer. */
export function searchHelp(answers: HelpAnswer[], text: string, topic: HelpTopic | null): HelpAnswer[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return answers.filter(
    (x) => (!topic || x.topic === topic) && words.every((w) => `${x.q} ${x.a}`.toLowerCase().includes(w)),
  );
}
