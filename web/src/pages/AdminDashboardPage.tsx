import { useQuery } from "@tanstack/react-query";
import { gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";

export function AdminDashboardPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
  });

  const metrics = [
    { label: "Open Jobs", value: data?.open_jobs ?? 0 },
    { label: "Applications Today", value: data?.applications_today ?? 0 },
    { label: "Unlocks Today", value: data?.unlocks_today ?? 0 },
    { label: "Unlock-to-Hire %", value: `${data?.unlock_to_hire_pct ?? 0}%` },
    { label: "KYC Queue Depth", value: data?.kyc_queue_depth ?? 0 },
    { label: "Oldest KYC Age", value: `${data?.oldest_kyc_minutes ?? 0}m` },
    { label: "Dead Letters", value: data?.dead_letters_count ?? 0 },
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
          label={isError ? "API Offline (Preview)" : isLoading ? "Syncing..." : "API Connected"}
          tone={isError ? "amber" : "teal"}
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
