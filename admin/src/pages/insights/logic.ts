import type { Feedback, Growth, Integration, Rules, Signal, SystemHealth } from "../../api/types";
import { toCsv } from "../metrics/logic";
import { formatSeconds, workerDown } from "../ops/logic";
import type { Tone } from "../users/logic";

/** Pure helpers of the pages from redesign step 6.10 (kept apart so they are unit-tested). */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "80%", or a dash when there is nothing to divide by. */
export const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

function pick<T extends string>(tabs: ReadonlyArray<{ value: T }>, raw: string | null): T {
  return tabs.find((t) => t.value === raw)?.value ?? tabs[0].value;
}

// ---------------------------------------------------------------- boosts
export type BoostState = "running" | "ended" | "refunded";
export const BOOST_TABS: Array<{ value: BoostState; label: string; empty: string }> = [
  { value: "running", label: "Running", empty: "No boost is running now." },
  { value: "ended", label: "Ended", empty: "No boost has ended yet." },
  { value: "refunded", label: "Refunded", empty: "No boost was refunded." },
];
export const parseBoostState = (raw: string | null) => pick(BOOST_TABS, raw);

// ---------------------------------------------------------------- feedback
export type FeedbackTab = "flagged" | "hidden" | "kept" | "all";
export const FEEDBACK_TABS: Array<{ value: FeedbackTab; label: string; empty: string }> = [
  { value: "flagged", label: "Flagged", empty: "Nothing flagged. The filters found no rating that needs a look." },
  { value: "hidden", label: "Hidden", empty: "Nothing is hidden." },
  { value: "kept", label: "Kept", empty: "No rating was looked at and kept yet." },
  { value: "all", label: "All ratings", empty: "No ratings yet." },
];
export const parseFeedbackTab = (raw: string | null) => pick(FEEDBACK_TABS, raw);

export const FLAGS: Record<Feedback["flags"][number], { short: string; long: string }> = {
  contact: { short: "Contact details", long: "Contains a phone number, a link or an address with @" },
  rude: { short: "Rude words", long: "Contains a word from our list of swear words" },
  after_report: { short: "After a report", long: "A low rating within 7 days after this person reported the writer" },
};

export type Decision = "kept" | "comment_hidden" | "hidden";
export const DECISIONS: Array<{ value: Decision; label: string; hint: string }> = [
  { value: "kept", label: "Keep as is", hint: "Everyone sees it, and it leaves the flagged list." },
  { value: "comment_hidden", label: "Hide the comment, keep the stars", hint: "The stars still count in the average." },
  { value: "hidden", label: "Hide the whole rating", hint: "Not shown and not counted in the average." },
];

export const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);

export function decidedText(d: Decision, name: string): string {
  if (d === "kept") return "The rating stays as it is.";
  if (d === "comment_hidden") return "The comment is hidden. The stars still count.";
  return `The rating is hidden. ${name}'s average is worked out again within a minute.`;
}

// ---------------------------------------------------------------- fraud signals
export const SEVERITY_TONE: Record<Signal["severity"], Tone> = { high: "coral", medium: "amber", low: "ink" };

export function signalText(s: Signal): { title: string; detail: string } {
  switch (s.kind) {
    case "fee_bypass":
      return { title: "Asked to pay outside Gigssy", detail: `Reported by ${plural(s.count, "different person", "different people")} in 30 days` };
    case "unlock_no_show":
      return {
        title: "Unlocks, then doesn't come",
        detail: `${plural(s.count, "no-show")} after an unlock in 30 days (${plural(s.out_of ?? 0, "contact")} unlocked)`,
      };
    case "cancels_after_unlock":
      return {
        title: "Cancels after workers opened the contact",
        detail: `${s.count} of ${plural(s.out_of ?? 0, "gig")} cancelled after an unlock, 30 days`,
      };
  }
}

/** Where the evidence is. */
export function signalLink(s: Signal): { to: string; label: string } {
  if (s.kind === "fee_bypass") return { to: `/admin/reports?user=${s.user_id}`, label: "Reports" };
  if (s.kind === "unlock_no_show") return { to: `/admin/no-shows?user=${s.user_id}`, label: "No-shows" };
  return { to: `/admin/users/${s.user_id}`, label: "Gigs" };
}

// ---------------------------------------------------------------- growth
export const MONTH_CHOICES = [3, 6, 12] as const;

/** "Dec", or "Jan 26" where the year changes meaning in a CSV or a long range. */
export function monthLabel(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
}

/** The newest group of joiners whose next month is over. */
export function backNextMonth(g: Growth): { pct: number; month: string } | null {
  for (const m of g.months) {
    const pct = m.back_pct[0];
    if (pct !== undefined && pct !== null) return { pct, month: m.month };
  }
  return null;
}

/** "3.1 : 1". A dash when nobody posted: there is nothing to compare with. */
export const ratio = (workers: number, clients: number) => (clients > 0 ? `${Math.round((workers / clients) * 10) / 10} : 1` : "—");

export function growthCsv(g: Growth): string {
  const later = Math.max(0, ...g.months.map((m) => m.back_pct.length));
  return toCsv(
    ["month_ist", "complete_month", "new_people", "gigs_posted", ...Array.from({ length: later }, (_, i) => `back_month${i + 1}_pct`)],
    [...g.months].reverse().map((m) => [
      m.month.slice(0, 7),
      !m.partial,
      m.new_people,
      m.jobs_posted,
      ...Array.from({ length: later }, (_, i) => m.back_pct[i] ?? null),
    ])
  );
}

// ---------------------------------------------------------------- system health
export interface ServiceRow {
  name: string;
  what: string;
  status: string;
  tone: Tone;
  note: string;
}

const SERVICES: Record<Integration["key"], [name: string, what: string]> = {
  payments: ["Payments", "Worker plans, boosts and refunds"],
  codes: ["Login codes", "Codes for sign-up and sign-in"],
  push: ["Phone notifications", "Alerts on people's phones"],
  storage: ["File storage", "ID documents and photos"],
  id_check: ["ID check", "Automatic KYC; staff can always check photos"],
  maps: ["Maps", "Address search and routes"],
  redis: ["Redis", "Limits and caches shared by all servers"],
  error_tracking: ["Error tracking", "Tells developers about crashes"],
};
const STATE: Record<Integration["state"], [string, Tone]> = {
  live: ["Set up", "teal"],
  test: ["Test mode", "amber"],
  off: ["Not set up", "ink"],
};

export const DATABASE_SLOW_MS = 100;

/** Gigssy's own parts first: those are measured. For the others we only know if they are set up. */
export function serviceRows(h: SystemHealth, when: (iso: string) => string): ServiceRow[] {
  const { health } = h;
  const down = workerDown(health.worker_last_seen_seconds);
  const slow = health.database_ms > DATABASE_SLOW_MS;
  const used: Partial<Record<Integration["key"], string | null>> = {
    payments: health.last_payment_message_at,
    codes: health.last_code_at,
    push: health.last_push_at,
  };
  return [
    { name: "Gigssy API", what: `Running since ${when(h.api_started_at)}`, status: "Healthy", tone: "teal", note: h.release ? `version ${h.release.slice(0, 7)}` : "answered now" },
    {
      name: "Database",
      what: `PostgreSQL · schema ${health.schema_revision ?? "unknown"}`,
      status: slow ? "Slow" : "Healthy",
      tone: slow ? "amber" : "teal",
      note: `${health.database_ms} ms`,
    },
    {
      name: "Worker",
      what: "Alerts, refunds and clean-up",
      status: down ? "Not running" : "Healthy",
      tone: down ? "coral" : "teal",
      note: health.worker_last_seen_seconds === null ? "never seen" : `seen ${formatSeconds(health.worker_last_seen_seconds)}`,
    },
    ...h.integrations.map((i) => {
      const [name, what] = SERVICES[i.key];
      const [status, tone] = STATE[i.state];
      const last = used[i.key];
      return {
        name: i.provider === "none" || i.provider === "redis" ? name : `${name} (${i.provider})`,
        what,
        status,
        tone,
        note: last ? `last used ${when(last)}` : i.key in used ? "never used" : "—",
      };
    }),
  ];
}

// ---------------------------------------------------------------- settings
export interface RuleRow {
  name: string;
  hint: string;
  value: string;
}

export function ruleGroups(r: Rules): Array<{ title: string; rows: RuleRow[] }> {
  return [
    {
      title: "Trust and safety",
      rows: [
        { name: "No-show limit", hint: `No-shows in ${r.no_show_window_days} days before applying pauses`, value: String(r.no_show_limit) },
        { name: "Apply pause", hint: "How long applying stays paused", value: plural(r.apply_pause_days, "day") },
        { name: "Auto-hide on reports", hint: `Reports from different people within ${r.auto_hide_window_hours} hours`, value: String(r.auto_hide_reporters) },
        { name: "KYC photo view", hint: "How long a link to an ID image works", value: `${r.kyc_image_seconds} s` },
      ],
    },
    {
      title: "Gigs and accounts",
      rows: [
        { name: "Rating window", hint: "Time after a gig to rate each other", value: `${r.rating_window_hours} h` },
        { name: "Default alert distance", hint: "For new workers; they can change it", value: `${r.default_alert_km} km` },
        { name: "Draft expiry", hint: "Drafts are deleted after", value: plural(r.draft_days, "day") },
        { name: "Account delete undo", hint: "Time before data is erased", value: plural(r.deletion_undo_days, "day") },
      ],
    },
    {
      title: "App and support",
      rows: [
        { name: "Terms version", hint: "People agree again when it changes", value: r.terms_version },
        { name: "Minimum app version", hint: "Older apps are asked to update", value: r.min_app_version },
        { name: "Login codes go by", hint: "Text message or email", value: r.code_channel === "sms" ? "SMS" : r.code_channel },
        { name: "Support email", hint: "Shown on the app's Help page", value: r.support_email ?? "Not set" },
        { name: "Support phone", hint: "Shown on the app's Help page", value: r.support_phone ?? "Not set" },
        { name: "Support reply time", hint: "Promised on the app's Help page", value: r.support_reply_hours ? `${r.support_reply_hours} h` : "Not set" },
      ],
    },
  ];
}
