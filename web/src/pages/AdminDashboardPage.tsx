import { useQuery } from "@tanstack/react-query";
import {
  Briefcase,
  Check,
  CircleCheck,
  ClipboardList,
  Activity,
  Eraser,
  Flag,
  Hourglass,
  IdCard,
  IndianRupee,
  Inbox,
  LockKeyhole,
  RotateCcw,
  Scale,
  Shield,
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
import { formatAge, formatSeconds, greeting, kpiTone, needsAttention, type Tone } from "./ops/logic";

type Key = keyof OpsKpiSnapshot;
interface Metric {
  key: Key;
  label: string;
  /** Small line under the number: its target or the days it covers. */
  hint?: string;
  /** Icon colour of a plain count; a queue takes the colour of its state instead. */
  tint?: "violet" | "blue" | "teal" | "amber";
  icon: LucideIcon;
  format?: (v: number | null | undefined) => string;
  to?: string;
  /** An age is meaningless for an empty queue: show "none waiting" when this count is 0. */
  emptyWhen?: Key;
}

const pct = (v: number | null | undefined) => (v === undefined || v === null ? "—" : `${v}%`);
const rupees = (v: number | null | undefined) => (v === undefined || v === null ? "—" : formatPaise(v));
const waited = (v: number | null | undefined) =>
  v === undefined || v === null ? "—" : v === 0 ? "nothing waiting" : formatSeconds(v).replace(" ago", "");

const GROUPS: Array<{ title: string; metrics: Metric[] }> = [
  {
    title: "Marketplace today",
    metrics: [
      { key: "open_jobs", label: "Open jobs", tint: "violet", icon: Briefcase, to: "/admin/jobs?status=open" },
      { key: "applications_today", label: "Applications today", hint: "IST", tint: "blue", icon: ClipboardList },
      { key: "unlocks_today", label: "Unlocks today", hint: "IST", tint: "teal", icon: LockKeyhole, to: "/admin/orders" },
      { key: "plan_paid_today_paise", label: "Paid for plans today", hint: "IST", tint: "teal", icon: IndianRupee, format: rupees, to: "/admin/orders" },
      { key: "unlock_to_hire_pct", label: "Unlock → completed", hint: "30 days", tint: "amber", icon: CircleCheck, format: pct },
    ],
  },
  {
    title: "Trust queues",
    metrics: [
      { key: "kyc_queue_depth", label: "KYC waiting", icon: IdCard, to: "/admin/kyc" },
      { key: "oldest_kyc_minutes", label: "Oldest KYC wait", hint: "target < 2 h", icon: IdCard, format: formatAge, to: "/admin/kyc", emptyWhen: "kyc_queue_depth" },
      { key: "police_checks_waiting", label: "Police checks waiting", icon: Shield, to: "/admin/police-checks" },
      {
        key: "oldest_police_minutes",
        label: "Oldest police check", icon: Shield,
        format: formatAge,
        to: "/admin/police-checks",
        emptyWhen: "police_checks_waiting",
      },
    ],
  },
  {
    title: "Safety",
    metrics: [
      { key: "open_reports", label: "Open reports", icon: Flag, to: "/admin/reports" },
      {
        key: "oldest_report_minutes",
        label: "Oldest open report", icon: Flag,
        format: formatAge,
        to: "/admin/reports",
        emptyWhen: "open_reports",
      },
      { key: "open_disputes", label: "Cases waiting for us", icon: Scale, to: "/admin/disputes" },
      {
        key: "oldest_dispute_minutes",
        label: "Longest case wait", icon: Scale,
        format: formatAge,
        to: "/admin/disputes",
        emptyWhen: "open_disputes",
      },
      { key: "no_shows_7d", label: "No-shows", hint: "7 days", icon: UserX, to: "/admin/no-shows" },
      { key: "apply_bans_active", label: "People who can't apply now", icon: UserX, to: "/admin/no-shows" },
    ],
  },
  {
    title: "Money",
    metrics: [
      { key: "refunds_waiting", label: "Refunds waiting", icon: RotateCcw, to: "/admin/payments" },
      {
        key: "oldest_refund_minutes",
        label: "Oldest refund waiting", icon: RotateCcw,
        format: formatAge,
        to: "/admin/payments",
        emptyWhen: "refunds_waiting",
      },
      { key: "refunds_failed", label: "Refunds failed", hint: "target 0", icon: RotateCcw, to: "/admin/payments" },
      { key: "stuck_unlocks", label: "Paid, not unlocked > 10 min", hint: "target 0", icon: ShoppingBag, to: "/admin/orders" },
    ],
  },
  {
    title: "Privacy and system",
    metrics: [
      { key: "deletions_pending", label: "Deletions waiting or running", icon: Eraser, to: "/admin/deletions" },
      { key: "deletions_stuck", label: "Deletions stuck", hint: "target 0", icon: Eraser, to: "/admin/deletions?show=stuck" },
      { key: "dead_letters_count", label: "Dead letters", hint: "target 0", icon: Inbox, to: "/admin/dead-letters" },
      { key: "worker_last_seen_seconds", label: "Worker last seen", hint: "every 30 s", icon: Activity, format: formatSeconds },
      { key: "outbox_oldest_seconds", label: "Oldest event waiting for the worker", icon: Hourglass, format: waited },
    ],
  },
];

const ICONS = Object.fromEntries(GROUPS.flatMap((g) => g.metrics.map((m) => [m.key, m.icon]))) as Record<Key, LucideIcon>;

const BORDER: Record<Tone, string> = {
  teal: "transparent",
  ink: "transparent",
  amber: "var(--color-amber)",
  coral: "var(--color-coral)",
};

export function AdminDashboardPage() {
  const { state } = useAuth();
  const { data, isError } = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
    refetchInterval: 60_000,
  });

  // No data = a dash, never a made-up 0: a zero must mean "the database says zero".
  const show = (v: number | null | undefined) => (v === undefined || v === null ? "—" : String(v));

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
                <span style={{ marginLeft: "auto", fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>
                  most urgent first
                </span>
              </>
            )}
          </div>
          {n > 0 && (
            <ul className="attention-list">
              {attention.waiting.map((item) => {
                const Icon = ICONS[item.key];
                return (
                  <li key={item.key} className="attention-row">
                    <span className={`icon-tile lg ${item.tone}`} aria-hidden>
                      <Icon size={22} />
                    </span>
                    <div className="attention-text">
                      <strong>{item.title}</strong>
                      <span style={{ fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>{item.detail}</span>
                    </div>
                    {item.minutes !== undefined && (
                      <div className="attention-wait">
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {formatAge(item.minutes)}
                        </div>
                        <div style={{ fontSize: "0.75rem", color: "var(--color-ink-muted)" }}>oldest wait</div>
                      </div>
                    )}
                    {item.to && (
                      <Link to={item.to} className="btn btn-primary" aria-label={`Review ${item.title}`}>
                        Review
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {attention.clear.length > 0 && (
            <div className="all-clear">
              <span style={{ color: "var(--color-ink-muted)" }}>All clear:</span>
              {attention.clear.map((name) => (
                <span key={name} className="clear-pill">
                  <Check size={14} strokeWidth={2.6} aria-hidden />
                  {name}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title} style={{ display: "grid", gap: "0.75rem" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>{g.title}</h2>
          <div className="kpi-grid">
            {g.metrics.map((m) => {
              const v = data?.[m.key];
              const empty = m.emptyWhen !== undefined && data?.[m.emptyWhen] === 0;
              const tone = empty ? "teal" : kpiTone(m.key, v);
              const text = empty ? "none waiting" : (m.format ?? show)(v);
              const Icon = m.icon;
              const body = (
                <>
                  <div className="kpi-tile-head">
                    {m.label}
                    <span className={`icon-tile ${tone === "ink" ? (m.tint ?? "") : tone}`} aria-hidden>
                      <Icon size={18} />
                    </span>
                  </div>
                  <div className={empty ? "kpi-value quiet" : "kpi-value"}>{text}</div>
                  {m.hint && <div className="kpi-hint">{m.hint}</div>}
                </>
              );
              const style = { borderColor: BORDER[tone] };
              return m.to ? (
                <Link key={m.key} to={m.to} className="kpi-tile" style={style} aria-label={`${m.label}${m.hint ? ` (${m.hint})` : ""}: ${text}`}>
                  {body}
                </Link>
              ) : (
                <div key={m.key} className="kpi-tile" style={style}>
                  {body}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <MapUsageSection />
    </div>
  );
}
