import { useQuery } from "@tanstack/react-query";
import {
  Briefcase,
  Check,
  CircleCheck,
  ClipboardList,
  Activity,
  ContactRound,
  Eraser,
  Flag,
  Hourglass,
  IdCard,
  IndianRupee,
  Inbox,
  LockKeyhole,
  Megaphone,
  RotateCcw,
  Scale,
  ShoppingBag,
  TriangleAlert,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import { formatPaise, gigssyWebApi } from "../api/client";
import type { OpsKpiSnapshot } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { StatusBadge } from "../components/StatusBadge";
import { MapUsageSection } from "./ops/MapUsageSection";
import { ActivityCharts } from "./ops/ActivityCharts";
import { formatAge, formatSeconds, greeting, kpiTone, needsAttention } from "./ops/logic";

type Key = keyof OpsKpiSnapshot;
interface Metric {
  key: Key;
  label: string;
  /** Small line under the number: its target or the days it covers. */
  hint?: string;
  /** Colour of a tile on top. */
  tint?: "violet" | "blue" | "teal" | "gold" | "amber";
  icon: LucideIcon;
  format?: (v: number | null | undefined) => string;
  to?: string;
}

const pct = (v: number | null | undefined) => (v === undefined || v === null ? "—" : `${v}%`);
const rupees = (v: number | null | undefined) => (v === undefined || v === null ? "—" : formatPaise(v));
const waited = (v: number | null | undefined) =>
  v === undefined || v === null ? "—" : v === 0 ? "nothing waiting" : formatSeconds(v).replace(" ago", "");

/** The day's big numbers: one row of tiles. */
const TODAY: { title: string; metrics: Metric[] } = {
  title: "Marketplace today",
  metrics: [
    { key: "open_jobs", label: "Open jobs", tint: "violet", icon: Briefcase, to: "/admin/jobs?status=open" },
    { key: "applications_today", label: "Applications today", hint: "since midnight", tint: "blue", icon: ClipboardList },
    { key: "unlocks_today", label: "Unlocks today", hint: "since midnight", tint: "teal", icon: LockKeyhole, to: "/admin/orders" },
    { key: "plan_paid_today_paise", label: "Paid for plans today", hint: "since midnight", tint: "gold", icon: IndianRupee, format: rupees, to: "/admin/orders" },
    { key: "unlock_to_hire_pct", label: "Unlock → completed", hint: "30 days", tint: "amber", icon: CircleCheck, format: pct },
  ],
};

/** Numbers that are not a queue for staff; the queues themselves are in "Needs attention" or "All clear". */
const ALSO: Metric[] = [
  { key: "no_shows_7d", label: "No-shows", hint: "7 days", icon: UserX, to: "/admin/no-shows" },
  { key: "apply_bans_active", label: "People who can't apply now", icon: LockKeyhole, to: "/admin/no-shows" },
  { key: "deletions_pending", label: "Deletions waiting or running", icon: Eraser, to: "/admin/deletions" },
  { key: "worker_last_seen_seconds", label: "Worker last seen", hint: "every 30 s", icon: Activity, format: formatSeconds, to: "/admin/health" },
  { key: "outbox_oldest_seconds", label: "Oldest event for the worker", icon: Hourglass, format: waited, to: "/admin/health" },
];

const QUEUE_ICONS: Partial<Record<Key, LucideIcon>> = {
  kyc_queue_depth: IdCard,
  open_reports: Flag,
  open_disputes: Scale,
  refunds_waiting: RotateCcw,
  refunds_failed: RotateCcw,
  contact_changes_waiting: ContactRound,
  announcements_waiting: Megaphone,
  stuck_unlocks: ShoppingBag,
  deletions_stuck: Eraser,
  dead_letters_count: Inbox,
  worker_last_seen_seconds: Activity,
};

// No data = a dash, never a made-up 0: a zero must mean "the database says zero".
const show = (v: number | null | undefined) => (v === undefined || v === null ? "—" : String(v));

function textOf(m: Metric, data: OpsKpiSnapshot | undefined) {
  const text = (m.format ?? show)(data?.[m.key]);
  return { text, name: `${m.label}${m.hint ? ` (${m.hint})` : ""}: ${text}` };
}

/** The day's big numbers, each in its own colour. */
function Today({ data }: { data: OpsKpiSnapshot | undefined }) {
  return (
    <section aria-label={TODAY.title} className="today-tiles">
      {TODAY.metrics.map((m) => {
        const { text, name } = textOf(m, data);
        const Icon = m.icon;
        const body = (
          <>
            <span className={`icon-tile ${m.tint ?? ""}`} aria-hidden>
              <Icon size={20} />
            </span>
            <span className="today-value">{text}</span>
            <span className="today-label">{m.label}</span>
            {m.hint && <span className="kpi-hint">{m.hint}</span>}
          </>
        );
        const look = `today-tile ${m.tint ?? ""}`;
        return m.to ? (
          <Link key={m.key} to={m.to} className={look} aria-label={name}>
            {body}
          </Link>
        ) : (
          <div key={m.key} className={look}>
            {body}
          </div>
        );
      })}
    </section>
  );
}

function AlsoCard({ data }: { data: OpsKpiSnapshot | undefined }) {
  return (
    <section className="queue-card" aria-label="Good to know">
      <h2>Good to know</h2>
      {ALSO.map((m) => {
        const { text, name } = textOf(m, data);
        const Icon = m.icon;
        return (
          <Link key={m.key} to={m.to ?? "/admin"} className="queue-line" data-tone={kpiTone(m.key, data?.[m.key])} aria-label={name}>
            <Icon size={17} aria-hidden />
            <span>
              {m.label}
              {m.hint && <small>{m.hint}</small>}
            </span>
            <strong>{text}</strong>
          </Link>
        );
      })}
    </section>
  );
}

export function AdminDashboardPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const { data, isError } = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
    refetchInterval: 60_000,
  });

  const firstName = state.status === "authenticated" ? state.me.display_name.trim().split(/\s+/)[0] : "";
  const attention = data ? needsAttention(data) : null;
  const n = attention?.waiting.length ?? 0;
  const summary = attention
    ? n === 0
      ? "Nothing needs a person right now. Everything is running."
      : `${n} ${n === 1 ? "queue needs" : "queues need"} a person right now.`
    : isError
      ? "The live numbers can't be loaded. Trying again every minute."
      : "Loading the live numbers…";

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>{firstName ? `${greeting()}, ${firstName}` : greeting()}</h1>
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-ink-muted)" }}>{summary}</p>
        </div>
        {isError && <StatusBadge label="Can't load KPIs" tone="coral" />}
      </div>

      <Today data={data} />

      <div className="overview-cols">
        {attention && (
          <section className="attention" aria-label="Needs attention">
            <div className={n === 0 ? "attention-head clear" : "attention-head"}>
              {n === 0 ? (
                <CircleCheck size={20} color="var(--color-teal-ink)" aria-hidden />
              ) : (
                <TriangleAlert size={20} color="var(--color-amber-ink)" aria-hidden />
              )}
              <h2>{n === 0 ? "Nothing waiting" : "Needs attention"}</h2>
              {n > 0 && (
                <>
                  <span className="nav-count" style={{ marginLeft: 0 }}>
                    {n}
                  </span>
                  <span style={{ marginLeft: "auto", fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>most urgent first</span>
                </>
              )}
            </div>
            {n > 0 && (
              <ul className="attention-list">
                {attention.waiting.map((item) => {
                  const Icon = QUEUE_ICONS[item.key] ?? TriangleAlert;
                  return (
                    <li key={item.key} className="attention-row">
                      <span className={`icon-tile ${item.tone}`} aria-hidden>
                        <Icon size={18} />
                      </span>
                      <div className="attention-text">
                        <strong>{item.title}</strong>
                        <span style={{ fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>{item.detail}</span>
                      </div>
                      {item.minutes !== undefined && (
                        <span className={`wait-pill ${item.tone}`} title="Oldest wait">
                          <Hourglass size={13} aria-hidden /> {formatAge(item.minutes)}
                          <span className="sr-only"> oldest wait</span>
                        </span>
                      )}
                      {item.to && (
                        <Link
                          to={item.to}
                          className={item.tone === "coral" ? "btn btn-primary" : "btn btn-outline"}
                          aria-label={`Review ${item.title}`}
                        >
                          Review
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <div className="overview-side">
          {attention && attention.clear.length > 0 && (
            <section className="queue-card" aria-label="All clear">
              <h2>All clear</h2>
              <div className="clear-pills">
                {attention.clear.map((c) => (
                  <Link key={c.name} to={c.to} className="clear-pill">
                    <Check size={14} strokeWidth={2.6} aria-hidden />
                    {c.name}
                  </Link>
                ))}
              </div>
            </section>
          )}
          <AlsoCard data={data} />
        </div>
      </div>

      {isAdmin && <ActivityCharts />}
      <MapUsageSection />
    </div>
  );
}
