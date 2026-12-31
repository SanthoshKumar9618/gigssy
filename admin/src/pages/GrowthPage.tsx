import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, TrendingUp } from "lucide-react";
import { ApiError, gigssyWebApi } from "../api/client";
import type { Growth } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { downloadCsv } from "../components/download";
import { PageTitle } from "../components/PageTitle";
import { Section } from "../components/Section";
import { Tiles } from "../components/Tiles";
import { WeekChart } from "../components/WeekChart";
import { backNextMonth, growthCsv, MONTH_CHOICES, monthLabel, ratio, share } from "./insights/logic";
import { pctText } from "./metrics/logic";

/** Redesign 6.10: who joins, who comes back and what they do, per month. Counts only. */
export function GrowthPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [months, setMonths] = useState<number>(6);
  const q = useQuery({
    queryKey: ["admin", "growth", months],
    queryFn: () => gigssyWebApi.getGrowth(months),
    enabled: isAdmin,
    staleTime: 300_000,
    placeholderData: keepPreviousData,
  });
  const g = q.data;

  const title = (
    <PageTitle icon={TrendingUp} title="Growth and retention">
      Who joins, who comes back, and what they do. Months are calendar months in India. Counts only, no personal data.
    </PageTitle>
  );
  if (!isAdmin) {
    return (
      <div style={{ display: "grid", gap: "1.25rem" }}>
        {title}
        <p role="alert" style={{ margin: 0 }}>
          Only admins can see growth.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        {title}
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <div className="segmented range" role="group" aria-label="Range">
            {MONTH_CHOICES.map((n) => (
              <button key={n} type="button" aria-pressed={n === months} aria-label={`${n} months`} onClick={() => setMonths(n)}>
                {n} m
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!g || q.isPlaceholderData}
            onClick={() => g && downloadCsv(`gigssy-growth-${g.months[0].month.slice(0, 7)}.csv`, growthCsv(g))}
          >
            <Download size={16} /> Export CSV
          </button>
        </div>
      </div>
      {q.isError ? (
        <p role="alert" className="card" style={{ margin: 0 }}>
          {q.error instanceof ApiError ? `${q.error.code}: ${q.error.message}` : "Can't reach the Gigssy API."}
        </p>
      ) : !g ? (
        <p className="card" style={{ margin: 0 }}>
          Loading…
        </p>
      ) : (
        <Numbers g={g} old={q.isPlaceholderData} />
      )}
    </div>
  );
}

function Numbers({ g, old }: { g: Growth; old: boolean }) {
  const back = backNextMonth(g);
  const most = Math.max(1, ...g.demand.map(([, n]) => n));
  const months = g.months.map((m) => ({ ...m, week_start: m.month }));
  const later = g.months.length - 1;
  return (
    <>
      <Tiles
        tiles={[
          { label: "People on Gigssy", value: g.people.toLocaleString("en-IN"), hint: `+${g.months[0].new_people} this month` },
          { label: "Workers : clients", value: ratio(g.applied_30d, g.posted_30d), hint: `${g.applied_30d} applied, ${g.posted_30d} posted, 30 days` },
          { label: "Back next month", value: back ? pctText(back.pct) : "—", hint: back ? `${monthLabel(back.month)} joiners` : "no full month yet" },
          { label: "Gigs filled", value: share(g.filled_30d, g.started_30d), hint: `${g.filled_30d} of ${g.started_30d} that were due, 30 days` },
        ]}
      />
      <div className={`chart-grid${old ? " old" : ""}`}>
        <WeekChart
          title="New people per month"
          note="Accounts created"
          unit="month"
          weeks={months}
          series={[{ label: "New people", color: "var(--chart-1)", value: (m) => m.new_people }]}
        />
        <WeekChart
          title="Gigs posted per month"
          note="By the day they were posted"
          unit="month"
          weeks={months}
          series={[{ label: "Gigs posted", color: "var(--chart-2)", value: (m) => m.jobs_posted }]}
        />
      </div>
      <Section title="Who came back, by the month they joined">
        <div className="table-scroll">
          <table className="table" aria-label="Who came back, by the month they joined">
            <thead>
              <tr>
                <th>Joined</th>
                <th>People</th>
                {Array.from({ length: later }, (_, i) => (
                  <th key={i}>Month {i + 1}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.months.map((m) => (
                <tr key={m.month}>
                  <td>{monthLabel(m.month)}</td>
                  <td className="mono">{m.new_people}</td>
                  {Array.from({ length: later }, (_, i) => (
                    <td key={i} className="mono">
                      {pctText(m.back_pct[i] ?? null)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted-line">Came back = applied to a gig or posted one in that month. A dash means the month isn&apos;t over, or nobody joined.</p>
      </Section>
      <Section title="Demand by category, last 30 days">
        {g.demand.length === 0 ? (
          <p className="muted-line">No gigs were posted in the last 30 days.</p>
        ) : (
          <dl className="funnel">
            {g.demand.map(([name, n]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  <span className="funnel-bar">
                    <i style={{ width: `${(n / most) * 100}%` }} />
                  </span>
                  <b>{n}</b>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Section>
    </>
  );
}
