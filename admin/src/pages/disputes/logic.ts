import type { AdminJobDetail, StaffDispute, StaffDisputeDetail } from "../../api/types";

/** Pure helpers for the Disputes page (kept apart so they are unit-tested). */

export type DisputeStatus = StaffDispute["status"];

export const DISPUTE_TABS: Array<{ value: DisputeStatus; label: string; empty: string }> = [
  { value: "open", label: "Open", empty: "No case is waiting for us. All clear." },
  { value: "waiting", label: "Waiting on user", empty: "No case is waiting for a person's answer." },
  { value: "resolved", label: "Decided", empty: "No case has been decided yet." },
];

export function parseDisputeStatus(raw: string | null): DisputeStatus {
  return DISPUTE_TABS.find((t) => t.value === raw)?.value ?? "open";
}

export const KIND_LABEL: Record<StaffDispute["kind"], string> = {
  unlock_refund: "Refund for an unlock",
  not_paid: "Pay not received",
  no_show: "About a no-show",
  gig_different: "Gig not as described",
  other: "Something else",
};

export type Answer = "ask" | "upheld" | "rejected";
export const ANSWERS: Array<{ value: Answer; label: string; hint: string }> = [
  { value: "ask", label: "Ask for more details", hint: "The case then waits for their answer." },
  { value: "upheld", label: "Agree with the person", hint: "Closes the case in their favour." },
  { value: "rejected", label: "Reject the claim", hint: "Closes the case. Say why." },
];

/** The server's limits: any question, but a decision needs a real sentence (10 to 1000 characters). */
export function answerValid(answer: Answer, message: string, tellOther: boolean, otherMessage: string): boolean {
  if (message.trim().length < (answer === "ask" ? 1 : 10)) return false;
  return answer === "ask" || !tellOther || otherMessage.trim().length > 0;
}

export const personName = (name: string | null) => name ?? "Hidden user";
export const otherRole = (d: StaffDispute) => (d.opened_as === "worker" ? "client" : "worker");
const workerId = (d: StaffDispute) => (d.opened_as === "worker" ? d.opened_by : d.against_id);

/** The decision itself changes nothing else: this is where the admin carries it out. */
export function nextStep(d: StaffDispute): { to: string; label: string } | undefined {
  if (d.kind === "unlock_refund") return { to: `/admin/orders?user=${d.opened_by}`, label: "Refund it in Orders" };
  const worker = workerId(d);
  if (d.kind === "no_show" && worker) return { to: `/admin/no-shows?user=${worker}`, label: "Open their no-shows" };
  return undefined;
}

export interface Moment {
  at: string;
  text: string;
}

/** What the records say, oldest first: the gig's changes, the worker's steps, and the case. */
export function whatHappened(d: StaffDisputeDetail, job: AdminJobDetail | undefined): Moment[] {
  const moments: Moment[] = [{ at: d.created_at, text: `${personName(d.opened_by_name)} opened this case` }];
  if (d.decided_at) moments.push({ at: d.decided_at, text: "Case decided" });
  for (const h of job?.history ?? []) {
    moments.push({ at: h.changed_at, text: h.from_status ? `Gig became ${h.to_status.replace(/_/g, " ")}` : "Gig posted" });
  }
  const a = job?.applicants.find((x) => x.freelancer_id === workerId(d));
  if (a) {
    const name = personName(a.display_name);
    moments.push({ at: a.applied_at, text: `${name} applied` });
    if (a.decided_at) moments.push({ at: a.decided_at, text: `${name} was ${a.status === "declined" ? "declined" : "accepted"}` });
    if (a.unlocked_at) moments.push({ at: a.unlocked_at, text: `${name} unlocked the contact` });
    if (a.arrived_at) moments.push({ at: a.arrived_at, text: `${name} said they arrived` });
  }
  return moments.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}
