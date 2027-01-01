import type { DeletionRequestItem, NoShowItem, OpsKpiSnapshot } from "../../api/types";

/** Pure helpers for the KPI page, the no-show disputes page and the deletion tracker. */

// ---------------------------------------------------------------- KPIs
export type Tone = "teal" | "amber" | "coral" | "ink";

/** Pilot targets: a number is fine (teal), worth a look (amber) or needs action now (coral). */
export function kpiTone(key: keyof OpsKpiSnapshot, value: number | null | undefined): Tone {
  if (value === undefined) return "ink";
  if (key === "worker_last_seen_seconds") return workerDown(value) ? "coral" : "teal";
  if (value === null) return "ink";
  switch (key) {
    case "outbox_oldest_seconds": // events wait for the worker; a few seconds is normal
      return value > 300 ? "coral" : value > 60 ? "amber" : "teal";
    case "oldest_kyc_minutes": // target: KYC decided within 2 h
      return value > 120 ? "coral" : value > 60 ? "amber" : "teal";
    case "oldest_dispute_minutes":
    case "oldest_report_minutes": // safety first: look within a day
      return value > 1440 ? "coral" : value > 240 ? "amber" : "teal";
    case "oldest_announcement_minutes":
    case "oldest_contact_change_minutes": // somebody can't get into their account
    case "oldest_refund_minutes": // money owed back: within hours
      return value > 1440 ? "coral" : value > 240 ? "amber" : "teal";
    case "refunds_failed": // the gateway refused: a person must act
    case "stuck_unlocks": // paid but no contact: the worst support ticket
    case "dead_letters_count": // target: zero
    case "deletions_stuck": // a legal deadline (DPDP)
      return value > 0 ? "coral" : "teal";
    case "open_disputes":
    case "open_reports":
    case "kyc_queue_depth":
    case "apply_bans_active":
    case "refunds_waiting":
    case "announcements_waiting":
    case "contact_changes_waiting":
      return value > 0 ? "amber" : "teal";
    default:
      return "ink"; // plain counts with no target
  }
}

/** The worker checks in every 30 s. No running worker, or quiet for 2 minutes = down. */
export const WORKER_DOWN_SECONDS = 120;

export function workerDown(seconds: number | null | undefined): boolean {
  return seconds === null || (seconds !== undefined && seconds > WORKER_DOWN_SECONDS);
}

/** Seconds as staff read them: "12 s", "4 min", "3 h". */
export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === undefined) return "—";
  if (seconds === null) return "not running";
  if (seconds < 60) return `${seconds} s ago`;
  return `${formatAge(Math.floor(seconds / 60))} ago`;
}

/** "95 min" reads badly; staff think in minutes, hours and days. */
export function formatAge(minutes: number | null | undefined): string {
  if (minutes === undefined || minutes === null) return "—";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} days`;
}

export interface AttentionItem {
  key: keyof OpsKpiSnapshot;
  /** Short name for the "All clear" pills. */
  name: string;
  /** What is waiting, e.g. "3 KYC submissions to review". */
  title: string;
  detail: string;
  /** Where to act; none when the fix is outside the console (restart the worker). */
  to?: string;
  count: number;
  /** Age of the oldest one; undefined when the API gives no age for this queue. */
  minutes?: number;
  tone: "amber" | "coral";
}

/** A queue with nothing in it, and its page. */
export interface ClearQueue {
  name: string;
  to: string;
}

type Queue = Pick<AttentionItem, "key" | "name" | "detail" | "to"> & {
  one: string;
  many: string;
  age?: keyof OpsKpiSnapshot;
};

const QUEUES: Queue[] = [
  { key: "open_reports", name: "Reports", one: "open report", many: "open reports", detail: "Reports · an admin decides", to: "/admin/reports", age: "oldest_report_minutes" },
  { key: "open_disputes", name: "Disputes", one: "case waiting for an answer", many: "cases waiting for an answer", detail: "Disputes · an admin answers", to: "/admin/disputes", age: "oldest_dispute_minutes" },
  { key: "kyc_queue_depth", name: "KYC", one: "ID to review", many: "IDs to review", detail: "KYC review · target under 2 h", to: "/admin/kyc", age: "oldest_kyc_minutes" },
  { key: "refunds_waiting", name: "Refunds", one: "refund waiting", many: "refunds waiting", detail: "Refunds · a second admin approves", to: "/admin/payments", age: "oldest_refund_minutes" },
  { key: "contact_changes_waiting", name: "Phone and email", one: "contact change waiting", many: "contact changes waiting", detail: "Phone and email · a second admin approves", to: "/admin/contact-changes", age: "oldest_contact_change_minutes" },
  { key: "announcements_waiting", name: "Announcements", one: "announcement waiting", many: "announcements waiting", detail: "Announcements · a second admin approves", to: "/admin/announcements", age: "oldest_announcement_minutes" },
  { key: "refunds_failed", name: "Failed refunds", one: "refund failed", many: "refunds failed", detail: "Refunds · the payment gateway refused", to: "/admin/payments" },
  { key: "stuck_unlocks", name: "Paid, not unlocked", one: "payment without its unlock", many: "payments without their unlock", detail: "Orders · paid over 10 minutes ago", to: "/admin/orders" },
  { key: "deletions_stuck", name: "Stuck deletions", one: "account deletion stuck", many: "account deletions stuck", detail: "Deletions · legal deadline (DPDP)", to: "/admin/deletions?show=stuck" },
  { key: "dead_letters_count", name: "Dead letters", one: "background event failed", many: "background events failed", detail: "Dead letters · fix the cause, then retry", to: "/admin/dead-letters" },
];

/** Splits the queues into what needs a person (red first, then longest wait) and what is clear. */
export function needsAttention(kpis: OpsKpiSnapshot): { waiting: AttentionItem[]; clear: ClearQueue[] } {
  const waiting: AttentionItem[] = [];
  const clear: ClearQueue[] = [];
  // Undefined = an older API without the field: say nothing rather than guess.
  let worker: AttentionItem | null = null;
  if (kpis.worker_last_seen_seconds !== undefined) {
    if (workerDown(kpis.worker_last_seen_seconds)) {
      const seen = kpis.worker_last_seen_seconds;
      worker = {
        key: "worker_last_seen_seconds",
        name: "Worker",
        title: "The background worker is not running",
        detail: `${seen === null ? "No running worker" : `Last seen ${formatSeconds(seen)}`} · alerts, refunds and expiry wait · restart the worker service`,
        count: 1,
        tone: "coral",
      };
    } else {
      clear.push({ name: "Worker", to: "/admin/health" });
    }
  }
  for (const { one, many, age, ...q } of QUEUES) {
    const count = kpis[q.key] ?? 0;
    if (!count) {
      clear.push({ name: q.name, to: q.to ?? "/admin" });
      continue;
    }
    const minutes = age ? (kpis[age] ?? undefined) : undefined;
    const late = kpiTone(q.key, count) === "coral" || (age !== undefined && kpiTone(age, minutes) === "coral");
    waiting.push({ ...q, count, minutes, title: `${count} ${count === 1 ? one : many}`, tone: late ? "coral" : "amber" });
  }
  waiting.sort((a, b) => Number(b.tone === "coral") - Number(a.tone === "coral") || (b.minutes ?? 0) - (a.minutes ?? 0));
  // A stopped worker holds up alerts, refunds and expiry for every queue: always first.
  if (worker) waiting.unshift(worker);
  return { waiting, clear };
}

/** "Good morning" by India time, whatever the laptop's time zone is. */
export function greeting(now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
  if (hour < 12) return "Good morning";
  return hour < 17 ? "Good afternoon" : "Good evening";
}

// ---------------------------------------------------------------- no-shows
export type NoShowStatus = "counted" | "voided";

export const NO_SHOW_TABS: Array<{ value: NoShowStatus; label: string; empty: string }> = [
  { value: "counted", label: "Counted", empty: "No counted no-shows." },
  { value: "voided", label: "Voided", empty: "No no-show has been voided yet." },
];

export function parseNoShowStatus(raw: string | null): NoShowStatus {
  return raw === "voided" ? "voided" : "counted";
}

/** The search box: any part of the worker's name, the gig's title or the client's name. */
export function noShowMatches(
  item: Pick<NoShowItem, "user_name" | "job_title" | "client_name">,
  search: string
): boolean {
  const wanted = search.trim().toLowerCase();
  return [item.user_name, item.job_title, item.client_name].some((v) => (v ?? "").toLowerCase().includes(wanted));
}

/** BR-15: 2 counted no-shows in 30 days pause applying for 7 days. The day is India's. */
export function banLabel(banUntil: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return `until ${day.format(new Date(banUntil))}`;
}

export function voidedMessage(res: { strikes_30d: number; ban_lifted: boolean }): string {
  if (res.ban_lifted) return "No-show voided. The apply ban ended: they can apply again now. They are told in the app.";
  return `No-show voided. ${res.strikes_30d} still count in the last 30 days. They are told in the app.`;
}

// ---------------------------------------------------------------- deletion tracker
/** Must match ERASURE_STEPS in backend/gigssy/composition.py (the saga's modules, in order). */
export const ERASURE_STEPS = ["identity", "jobs", "chat", "notifications", "safety", "media", "reviews", "trust"] as const;

export function missingSteps(steps: Record<string, string> | null | undefined): string[] {
  return ERASURE_STEPS.filter((s) => !steps?.[s]);
}

export const DELETION_TABS: Array<{ value: DeletionFilter; label: string; empty: string }> = [
  { value: "open", label: "In progress", empty: "No deletion is waiting or running." },
  { value: "stuck", label: "Stuck", empty: "Nothing stuck." },
  { value: "completed", label: "Completed", empty: "No account has been erased yet." },
  { value: "held", label: "On hold", empty: "Nothing keeps a deletion waiting." },
  { value: "cancelled", label: "Undone", empty: "Nobody has undone a deletion request." },
];
export type DeletionFilter = "open" | "stuck" | "held" | "completed" | "cancelled";

export function parseDeletionFilter(raw: string | null): DeletionFilter {
  return DELETION_TABS.find((t) => t.value === raw)?.value ?? "open";
}

/** The API filters by one status; "open" and "stuck" are narrowed here. */
export function deletionMatches(item: DeletionRequestItem, filter: DeletionFilter): boolean {
  if (filter === "stuck") return item.stuck;
  if (filter === "held") return item.held_for !== null;
  if (filter === "open") return item.status === "requested" || item.status === "in_progress";
  return item.status === filter;
}

export const HELD_FOR: Record<NonNullable<DeletionRequestItem["held_for"]>, string> = {
  hold: "held by an admin",
  report: "a serious report about them is open",
  case: "a case about them is open",
};

/** One line on where a request stands. */
export function deletionStage(item: DeletionRequestItem, now = new Date()): { label: string; tone: Tone } {
  if (item.stuck) return { label: "stuck", tone: "coral" };
  switch (item.status) {
    case "requested": {
      const ms = new Date(item.erase_after).getTime() - now.getTime();
      if (ms <= 0 && item.held_for) return { label: "on hold", tone: "amber" };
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

export function minutesSince(iso: string | null, now: Date = new Date()): number {
  return iso ? Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)) : 0;
}
