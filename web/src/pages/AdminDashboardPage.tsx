import { useQuery } from "@tanstack/react-query";
import { gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";

export function AdminDashboardPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
    refetchInterval: 60_000,
  });

  // No data = a dash, never a made-up 0: a zero must mean "the database says zero".
  const show = (v: number | undefined, suffix = "") => (v === undefined ? "—" : `${v}${suffix}`);
  const metrics = [
    { label: "Open jobs", value: show(data?.open_jobs) },
    { label: "Applications today (IST)", value: show(data?.applications_today) },
    { label: "Unlocks today (IST)", value: show(data?.unlocks_today) },
    { label: "Unlock → completed (30 days)", value: show(data?.unlock_to_hire_pct, "%") },
    { label: "KYC waiting", value: show(data?.kyc_queue_depth) },
    { label: "Oldest KYC wait", value: show(data?.oldest_kyc_minutes, " min") },
    { label: "Dead letters", value: show(data?.dead_letters_count) },
  ];

  return (
    <div style={{ display: "grid", gap: "1.5rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1>Operations KPIs</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Pilot targets: Feed p95 &lt; 300ms • KYC turnaround &lt; 2h • Zero dead letters
          </p>
        </div>
        <StatusBadge
          label={isError ? "Can't load KPIs" : isLoading ? "Loading…" : "Live from database"}
          tone={isError ? "coral" : "teal"}
        />
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
          gap: "1rem",
        }}
      >
        {metrics.map((m) => (
          <div key={m.label} className="card">
            <div style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>{m.label}</div>
            <div className="mono" style={{ fontSize: "1.65rem", fontWeight: 700, marginTop: "0.35rem" }}>
              {m.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
