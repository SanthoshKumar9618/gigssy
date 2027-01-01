import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { gigssyWebApi } from "../../api/client";
import { WeekChart } from "../../components/WeekChart";

/** Same range as the Weekly metrics page opens with, so the two pages share one answer. */
const WEEKS = 12;

/** What people did and what they paid, per week. Admins only: the API refuses reviewers. */
export function ActivityCharts() {
  const { data, isError } = useQuery({
    queryKey: ["admin", "metrics", WEEKS],
    queryFn: () => gigssyWebApi.getWeeklyMetrics(WEEKS),
    retry: false,
    staleTime: 300_000,
  });
  return (
    <section aria-label="Activity" style={{ display: "grid", gap: "0.75rem" }}>
      <div className="overview-head">
        <h2>Last {WEEKS} weeks</h2>
        <Link to="/admin/metrics">All weekly metrics</Link>
      </div>
      {!data ? (
        <p className="muted-line">{isError ? "The weekly numbers can't be loaded." : "Loading the weekly numbers…"}</p>
      ) : (
        <div className="chart-grid">
          <WeekChart
            title="Gigs and applications"
            note="Per week"
            weeks={data.weeks}
            series={[
              { label: "Gigs posted", color: "var(--chart-1)", value: (w) => w.jobs_posted },
              { label: "Applications", color: "var(--chart-2)", value: (w) => w.applications },
            ]}
          />
          <WeekChart
            title="Money paid to Gigssy"
            note="Per week, before refunds"
            weeks={data.weeks}
            stacked
            format={(v) => `₹${v.toLocaleString("en-IN")}`}
            series={[
              { label: "Unlocks", color: "var(--chart-1)", value: (w) => w.unlock_paid_paise / 100 },
              { label: "Boosts", color: "var(--chart-2)", value: (w) => w.boost_paid_paise / 100 },
              { label: "Plans", color: "var(--chart-3)", value: (w) => w.plan_paid_paise / 100 },
            ]}
          />
        </div>
      )}
    </section>
  );
}
