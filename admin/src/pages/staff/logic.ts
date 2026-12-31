import type { AuditRow, StaffMember } from "../../api/types";
import { formatPaise } from "../../api/client";
import { toCsv } from "../metrics/logic";
import { label } from "../users/logic";

/** Pure helpers for the Audit log and Staff pages (kept apart so they are unit-tested). */

export type AuditKind = "staff" | "system" | "user" | "all";
export const AUDIT_TABS: Array<{ value: AuditKind; label: string }> = [
  { value: "staff", label: "Staff" },
  { value: "system", label: "Automatic" },
  { value: "user", label: "App users" },
  { value: "all", label: "Everything" },
];

export function parseKind(raw: string | null): AuditKind {
  return AUDIT_TABS.find((t) => t.value === raw)?.value ?? "staff";
}

/** The part of the action before the dot. */
export const AUDIT_GROUPS: Array<{ value: string; label: string }> = [
  { value: "pii", label: "Personal data opened" },
  { value: "export", label: "Excel downloads" },
  { value: "kyc", label: "KYC decisions" },
  { value: "report", label: "Reports" },
  { value: "dispute", label: "Disputes" },
  { value: "user", label: "Suspensions" },
  { value: "no_show", label: "No-shows" },
  { value: "rating", label: "Ratings hidden or kept" },
  { value: "signal", label: "Fraud signals dismissed" },
  { value: "job", label: "Jobs" },
  { value: "contact", label: "Phone and email changes" },
  { value: "order", label: "Payments asked about" },
  { value: "message", label: "Messages to people" },
  { value: "announcement", label: "Announcements" },
  { value: "note", label: "Staff notes" },
  { value: "queue", label: "Taken from the list" },
  { value: "refund", label: "Refunds" },
  { value: "price", label: "Prices" },
  { value: "category", label: "Categories" },
  { value: "plan", label: "Worker plan" },
  { value: "staff", label: "Staff and roles" },
  { value: "password", label: "Passwords set by us" },
  { value: "audit", label: "Audit log exports" },
  { value: "address", label: "Gig addresses opened" },
  { value: "data", label: "Data downloads" },
];

export interface AuditQuery {
  kind?: "staff" | "system" | "user";
  group?: string;
  actor_id?: string;
  about_id?: string;
  first_day?: string;
  last_day?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The address bar can hold anything: only what the server accepts is sent. */
export function auditQuery(params: URLSearchParams): AuditQuery {
  const kind = parseKind(params.get("kind"));
  const pick = (key: string, test: (v: string) => boolean) => {
    const v = params.get(key);
    return v && test(v) ? v : undefined;
  };
  const q: AuditQuery = {
    kind: kind === "all" ? undefined : kind,
    group: pick("action", (v) => AUDIT_GROUPS.some((g) => g.value === v)),
    actor_id: pick("by", (v) => UUID.test(v)),
    about_id: pick("user", (v) => UUID.test(v)),
    first_day: pick("from", (v) => DAY.test(v)),
    last_day: pick("to", (v) => DAY.test(v)),
  };
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined));
}

/** Ids say nothing to a reader; the CSV keeps them. */
const isId = (k: string, v: unknown) => k.endsWith("_id") || (typeof v === "string" && UUID.test(v));

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function value(key: string, v: unknown): string {
  if (typeof v === "number" && key.endsWith("_paise")) return formatPaise(v);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object") ? v.join(", ") : `${v.length} changed`;
  if (isObject(v)) {
    return Object.entries(v)
      .filter(([k, x]) => !isId(k, x))
      .map(([k, x]) => `${label(k)} ${value(key, x)}`)
      .join(", ");
  }
  return label(String(v));
}

/** What the entry stored, in one line. Ids are left out: the row links to the person or gig. */
export function auditDetails(data: AuditRow["data"]): string {
  const parts: string[] = [];
  const { before, after } = data;
  if (isObject(before) && isObject(after)) {
    for (const k of Object.keys(after)) parts.push(`${label(k.replace(/_paise$/, ""))}: ${value(k, before[k])} → ${value(k, after[k])}`);
  }
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === "" || k === "before" || k === "after") continue;
    if (isId(k, v) || (isObject(v) && value(k, v) === "")) continue;
    if (k === "note" || k === "reason") parts.push(/\s/.test(String(v)) ? `“${v}”` : label(String(v)));
    else parts.push(`${label(k.replace(/_paise$/, ""))}: ${value(k, v)}`);
  }
  return parts.join(" · ");
}

export function actorName(r: AuditRow): string {
  if (r.actor_kind === "system" && !r.actor_id) return "System";
  return r.actor_name ?? "Deleted account";
}

/** Where the target can be opened, and what to call it. */
export function auditTarget(r: AuditRow): { text: string; to?: string } {
  if (r.entity_type === "job" && r.entity_id) return { text: r.label ?? "A gig", to: `/admin/jobs/${r.entity_id}` };
  if (r.about_id) {
    const name = r.about_name ?? "Deleted account";
    return { text: r.label ? `${r.label} · ${name}` : name, to: `/admin/users/${r.about_id}` };
  }
  const job = r.data.job_id;
  if (typeof job === "string" && UUID.test(job)) return { text: "A gig", to: `/admin/jobs/${job}` };
  const what = r.data.category ?? r.data.code ?? r.data.kind;
  const type = label(r.entity_type);
  return { text: typeof what === "string" ? `${type} · ${label(what)}` : type };
}

export function auditCsv(rows: AuditRow[]): string {
  return toCsv(
    ["time_utc", "kind", "who", "who_id", "action", "target_type", "target_id", "person", "person_id", "label", "details", "ip"],
    rows.map((r) => [
      r.at,
      r.actor_kind,
      actorName(r),
      r.actor_id,
      r.action,
      r.entity_type,
      r.entity_id,
      r.about_name,
      r.about_id,
      r.label,
      JSON.stringify(r.data),
      r.ip,
    ])
  );
}

// ---------------------------------------------------------------- staff
export const isAdminMember = (m: StaffMember) => m.roles.includes("admin");

/** Checked against the server's own rules, not the design: only these two roles exist. */
export const PERMISSIONS: Array<{ what: string; reviewer: boolean; admin: boolean }> = [
  { what: "Read users, jobs, orders, reports and disputes", reviewer: true, admin: true },
  { what: "Open ID documents, decide KYC", reviewer: true, admin: true },
  { what: "See phone numbers and emails, download Excel reports", reviewer: false, admin: true },
  { what: "Decide reports and disputes", reviewer: false, admin: true },
  { what: "Hide ratings and dismiss fraud signals", reviewer: false, admin: true },
  { what: "Suspend accounts, void no-shows, cancel gigs", reviewer: false, admin: true },
  { what: "Ask for a refund, or approve one another admin asked for", reviewer: false, admin: true },
  { what: "Change prices, categories and the worker plan", reviewer: false, admin: true },
  { what: "See weekly metrics, growth and the audit log", reviewer: false, admin: true },
  { what: "Add and remove reviewers, reset a colleague's sign-in code", reviewer: false, admin: true },
];

/** "now", "2 h ago", "3 d ago". The console refreshes its session every 15 minutes at most. */
export function activeAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return "—";
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 20) return "now";
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`;
}
