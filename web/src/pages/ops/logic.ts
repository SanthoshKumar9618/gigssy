import type { DeletionRequestItem, NoShowItem, OpsKpiSnapshot } from "../../api/types";

/** Pure helpers for the KPI page, the no-show disputes page and the deletion tracker. */

// ---------------------------------------------------------------- KPIs
export type Tone = "teal" | "amber" | "coral" | "ink";

/** Pilot targets: a number is fine (teal), worth a look (amber) or needs action now (coral). */
export function kpiTone(key: keyof OpsKpiSnapshot, value: number | undefined): Tone {
  if (value === undefined) return "ink";
  switch (key) {
    case "oldest_kyc_minutes": // target: KYC decided within 2 h
      return value > 120 ? "coral" : value > 60 ? "amber" : "teal";
    case "oldest_police_minutes": // a day is fine, three is not
      return value > 3 * 1440 ? "coral" : value > 1440 ? "amber" : "teal";
    case "oldest_report_minutes": // safety first: look within a day
      return value > 1440 ? "coral" : value > 240 ? "amber" : "teal";
    case "oldest_refund_minutes": // money owed back: within hours
      return value > 1440 ? "coral" : value > 240 ? "amber" : "teal";
    case "refunds_failed": // the gateway refused: a person must act
    case "stuck_unlocks": // paid but no contact: the worst support ticket
    case "dead_letters_count": // target: zero
    case "deletions_stuck": // a legal deadline (DPDP)
      return value > 0 ? "coral" : "teal";
    case "open_reports":
    case "police_checks_waiting":
    case "kyc_queue_depth":
    case "apply_bans_active":
    case "refunds_waiting":
      return value > 0 ? "amber" : "teal";
    default:
      return "ink"; // plain counts with no target
  }
}

/** "95 min" reads badly; staff think in minutes, hours and days. */
export function formatAge(minutes: number | undefined): string {
  if (minutes === undefined) return "—";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} days`;
}

// ---------------------------------------------------------------- no-shows
export type NoShowStatus = "counted" | "voided";

export const NO_SHOW_TABS: Array<{ value: NoShowStatus; label: string; empty: string }> = [
  { value: "counted", label: "Counted", empty: "No counted no-shows." },
  { value: "voided", label: "Voided after a dispute", empty: "No no-show has been voided yet." },
];

export function parseNoShowStatus(raw: string | null): NoShowStatus {
  return raw === "voided" ? "voided" : "counted";
}

/** BR-15: 2 counted no-shows in 30 days pause applying for 7 days; 3 go to review. */
export function strikeLabel(item: Pick<NoShowItem, "strikes_30d" | "ban_until">): string {
  const n = `${item.strikes_30d} in 30 days`;
  return item.ban_until ? `${n} · can't apply` : n;
}

export function voidedMessage(res: { strikes_30d: number; ban_lifted: boolean }): string {
  if (res.ban_lifted) return "No-show voided. The apply ban ended: they can apply again now. They are told in the app.";
  return `No-show voided. ${res.strikes_30d} still count in the last 30 days. They are told in the app.`;
}

// ---------------------------------------------------------------- deletion tracker
/** Must match ERASURE_STEPS in backend/gigssy/composition.py (the saga's modules, in order). */
export const ERASURE_STEPS = ["identity", "jobs", "chat", "notifications", "safety", "media", "reviews"] as const;

export function missingSteps(steps: Record<string, string> | null | undefined): string[] {
  return ERASURE_STEPS.filter((s) => !steps?.[s]);
}

export const DELETION_TABS: Array<{ value: DeletionFilter; label: string; empty: string }> = [
  { value: "open", label: "In progress", empty: "No deletion is waiting or running." },
  { value: "stuck", label: "Stuck", empty: "Nothing stuck." },
  { value: "completed", label: "Completed", empty: "No account has been erased yet." },
  { value: "rejected", label: "Undone", empty: "Nobody has undone a deletion request." },
];
export type DeletionFilter = "open" | "stuck" | "completed" | "rejected";

export function parseDeletionFilter(raw: string | null): DeletionFilter {
  return DELETION_TABS.find((t) => t.value === raw)?.value ?? "open";
}

/** The API filters by one status; "open" and "stuck" are narrowed here. */
export function deletionMatches(item: DeletionRequestItem, filter: DeletionFilter): boolean {
  if (filter === "stuck") return item.stuck;
  if (filter === "open") return item.status === "requested" || item.status === "in_progress";
  return item.status === filter;
}

/** One line on where a request stands. */
export function deletionStage(item: DeletionRequestItem, now = new Date()): { label: string; tone: Tone } {
  if (item.stuck) return { label: "stuck", tone: "coral" };
  switch (item.status) {
    case "requested": {
      const ms = new Date(item.erase_after).getTime() - now.getTime();
      if (ms <= 0) return { label: "starts within the hour", tone: "amber" };
      const h = Math.ceil(ms / 3_600_000);
      return { label: h > 48 ? `undo window: ${Math.ceil(h / 24)} days left` : `undo window: ${h} h left`, tone: "ink" };
    }
    case "in_progress":
      return { label: `erasing: ${ERASURE_STEPS.length - missingSteps(item.steps).length}/${ERASURE_STEPS.length}`, tone: "amber" };
    case "completed":
      return { label: "erased", tone: "teal" };
    default:
      return { label: "undone by the user", tone: "ink" };
  }
}
