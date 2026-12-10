import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { gigssyWebApi } from "../api/client";
import type { OpsKpiSnapshot } from "../api/types";
import { StatusBadge } from "../components/StatusBadge";
import { formatAge, kpiTone, type Tone } from "./ops/logic";

type Key = keyof OpsKpiSnapshot;
interface Metric {
  key: Key;
  label: string;
  format?: (v: number | undefined) => string;
  to?: string;
  /** An age is meaningless for an empty queue: show "none waiting" when this count is 0. */
  emptyWhen?: Key;
}

const pct = (v: number | undefined) => (v === undefined ? "—" : `${v}%`);

const GROUPS: Array<{ title: string; metrics: Metric[] }> = [
  {
    title: "Marketplace",
    metrics: [
      { key: "open_jobs", label: "Open jobs", to: "/admin/jobs?status=open" },
      { key: "applications_today", label: "Applications today (IST)" },
      { key: "unlocks_today", label: "Unlocks today (IST)", to: "/admin/orders" },
      { key: "unlock_to_hire_pct", label: "Unlock → completed (30 days)", format: pct },
    ],
  },
  {
    title: "Trust queues",
    metrics: [
      { key: "kyc_queue_depth", label: "KYC waiting", to: "/admin/kyc" },
      { key: "oldest_kyc_minutes", label: "Oldest KYC wait (target < 2 h)", format: formatAge, to: "/admin/kyc", emptyWhen: "kyc_queue_depth" },
      { key: "police_checks_waiting", label: "Police checks waiting", to: "/admin/police-checks" },
      {
        key: "oldest_police_minutes",
        label: "Oldest police check",
        format: formatAge,
        to: "/admin/police-checks",
        emptyWhen: "police_checks_waiting",
      },
    ],
  },
  {
    title: "Safety",
    metrics: [
      { key: "open_reports", label: "Open reports", to: "/admin/reports" },
      {
        key: "oldest_report_minutes",
        label: "Oldest open report",
        format: formatAge,
        to: "/admin/reports",
        emptyWhen: "open_reports",
      },
      { key: "no_shows_7d", label: "No-shows (7 days)", to: "/admin/no-shows" },
      { key: "apply_bans_active", label: "People who can't apply now", to: "/admin/no-shows" },
    ],
  },
  {
    title: "Money",
    metrics: [
      { key: "refunds_waiting", label: "Refunds waiting", to: "/admin/payments" },
      {
        key: "oldest_refund_minutes",
        label: "Oldest refund waiting",
        format: formatAge,
        to: "/admin/payments",
        emptyWhen: "refunds_waiting",
      },
      { key: "refunds_failed", label: "Refunds failed (target 0)", to: "/admin/payments" },
      { key: "stuck_unlocks", label: "Paid, not unlocked > 10 min (target 0)", to: "/admin/orders" },
    ],
  },
  {
    title: "Privacy and system",
    metrics: [
      { key: "deletions_pending", label: "Deletions waiting or running", to: "/admin/deletions" },
      { key: "deletions_stuck", label: "Deletions stuck (target 0)", to: "/admin/deletions?show=stuck" },
      { key: "dead_letters_count", label: "Dead letters (target 0)", to: "/admin/dead-letters" },
    ],
  },
];

const BORDER: Record<Tone, string> = {
  teal: "var(--color-border)",
  ink: "var(--color-border)",
  amber: "var(--color-amber)",
  coral: "var(--color-coral)",
};

export function AdminDashboardPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
    refetchInterval: 60_000,
  });

  // No data = a dash, never a made-up 0: a zero must mean "the database says zero".
  const show = (v: number | undefined) => (v === undefined ? "—" : String(v));

  return (
    <div style={{ display: "grid", gap: "1.5rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1>Operations KPIs</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Live, every minute. An amber or red edge means a queue needs someone; click a number to open it.
          </p>
        </div>
        <StatusBadge
          label={isError ? "Can't load KPIs" : isLoading ? "Loading…" : "Live from database"}
          tone={isError ? "coral" : "teal"}
        />
      </div>

      {GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title} style={{ display: "grid", gap: "0.6rem" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>{g.title}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "1rem" }}>
            {g.metrics.map((m) => {
              const v = data?.[m.key];
              const empty = m.emptyWhen !== undefined && data?.[m.emptyWhen] === 0;
              const tone = empty ? "teal" : kpiTone(m.key, v);
              const text = empty ? "none waiting" : (m.format ?? show)(v);
              const body = (
                <>
                  <div style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>{m.label}</div>
                  <div className="mono" style={{ fontSize: "1.65rem", fontWeight: 700, marginTop: "0.35rem" }}>
                    {text}
                  </div>
                </>
              );
              const style = { borderColor: BORDER[tone], borderWidth: tone === "amber" || tone === "coral" ? 2 : 1 };
              return m.to ? (
                <Link
                  key={m.key}
                  to={m.to}
                  className="card"
                  style={{ ...style, color: "inherit", textDecoration: "none" }}
                  aria-label={`${m.label}: ${text}`}
                >
                  {body}
                </Link>
              ) : (
                <div key={m.key} className="card" style={style}>
                  {body}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
