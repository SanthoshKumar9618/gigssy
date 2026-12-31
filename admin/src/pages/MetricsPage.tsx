import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChartColumn, Download, RefreshCw } from "lucide-react";
import { ApiError, gigssyWebApi } from "../api/client";
import type { Cohort, WeekMetrics, WeeklyMetrics } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { downloadCsv } from "../components/download";
import { PageTitle } from "../components/PageTitle";
import { Section } from "../components/Section";
import { StatusBadge } from "../components/StatusBadge";
import { WeekChart } from "../components/WeekChart";
import {
  WEEK_CHOICES,
  cohortCsv,
  csvName,
  currentWeek,
  fullWeeksWithData,
  minutesText,
  moneyText,
  pctText,
  weekLabel,
  weeklyCsv,
} from "./metrics/logic";
import { when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 403 ? "Only admins can see the weekly metrics." : err.message || err.code;
  return "Can't reach the Gigssy API.";
}

/**
 * F5.3: the weekly pilot numbers (unlock-to-hire, median response, no-show rate, growth,
 * money) and signup cohorts, with CSV downloads for investor updates. Counts only: no names.
 */
export function MetricsPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [weeks, setWeeks] = useState<number>(12);
  const [asTable, setAsTable] = useState(false);
  const q = useQuery({
    queryKey: ["admin", "metrics", weeks],
    queryFn: () => gigssyWebApi.getWeeklyMetrics(weeks),
    enabled: isAdmin,
    staleTime: 300_000, // the slowest read of the console, and weeks change slowly
    placeholderData: keepPreviousData, // the charts stay while another range loads
  });

  if (!isAdmin) {
    return (
      <div style={{ display: "grid", gap: "1rem" }}>
        <h1>Weekly metrics</h1>
        <p role="alert" style={{ margin: 0 }}>
          Only admins can see the weekly metrics and download the export.
        </p>
      </div>
    );
  }

  const m = q.data;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ChartColumn} title="Weekly metrics">
          Pilot numbers per week (Monday to Sunday, India time). Counts only, no personal data, so the CSV is safe to
          share in an investor update.
        </PageTitle>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <div className="segmented range" role="group" aria-label="Range">
            {WEEK_CHOICES.map((n) => (
              <button key={n} type="button" aria-pressed={n === weeks} aria-label={`${n} weeks`} onClick={() => setWeeks(n)}>
                {n} wk
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-outline" onClick={() => setAsTable(!asTable)}>
            {asTable ? "View as charts" : "View as table"}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!m}
            onClick={() => m && downloadCsv(csvName("weekly", m.generated_at), weeklyCsv(m))}
          >
            <Download size={16} /> Weekly CSV
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!m}
            onClick={() => m && downloadCsv(csvName("cohorts", m.generated_at), cohortCsv(m))}
          >
            <Download size={16} /> Cohorts CSV
          </button>
        </div>
      </div>

      {q.isError ? (
        <p role="alert" className="card" style={{ margin: 0 }}>
          {describeError(q.error)}
        </p>
      ) : !m ? (
        <p className="card" style={{ margin: 0 }}>
          Loading metrics…
        </p>
      ) : (
        <>
          <Tiles m={m} />
          {asTable ? <WeeksTable m={m} /> : <Charts m={m} old={q.isPlaceholderData} />}
          <p className="muted-line">
            {!asTable && m.weeks.some((w) => w.partial) && "* This week is still running, so its bars are lighter. "}
            Generated {when(m.generated_at)}.
          </p>
          <CohortTable title="Freelancer cohorts: % who applied to a gig" list={m.freelancer_cohorts} />
          <CohortTable title="Client cohorts: % who posted a gig" list={m.client_cohorts} />
          <details className="card">
            <summary>How each number is counted</summary>
            <ul style={{ marginBottom: 0 }}>
              <li>Hires: applications the client accepted that week.</li>
              <li>Unlock → completed: of the contacts unlocked that week, how many gigs were completed.</li>
              <li>Median response: time from applying to the client's accept or decline (withdrawn ones left out).</li>
              <li>No-show rate: counted no-shows ÷ (completed + no-shows) for gigs that ended that week. Voided disputes don't count.</li>
              <li>Revenue: what was paid that week (gross, before refunds and GST split).</li>
              <li>Cohorts: people who joined in a week; each column is a later week. A dash means that week isn't over yet.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}

const weekNote = (w: WeekMetrics) => (w.partial ? "week so far" : `week of ${weekLabel(w.week_start)}`);

function Tiles({ m }: { m: WeeklyMetrics }) {
  const now = currentWeek(m.weeks);
  const full = fullWeeksWithData(m.weeks);
  if (!now) return null;
  const money = now.unlock_paid_paise + now.boost_paid_paise + now.plan_paid_paise;
  const tiles = [
    { label: "Applications", value: String(now.applications), hint: weekNote(now) },
    { label: "Hires", value: String(now.hires), hint: weekNote(now) },
    {
      label: "Revenue",
      value: moneyText(money),
      hint: `${moneyText(now.unlock_paid_paise)} unlocks + ${moneyText(now.boost_paid_paise)} boosts + ${moneyText(now.plan_paid_paise)} plan`,
    },
    {
      label: "Full weeks with data",
      value: full >= 8 ? String(full) : `${full} of 8`,
      hint: full >= 8 ? "seed-round goal reached (8)" : `goal for the seed round${m.weeks.length < 9 ? `; ${m.weeks.length} weeks loaded` : ""}`,
    },
  ];
  return (
    <div className="kpi-grid">
      {tiles.map((t) => (
        <div key={t.label} className="kpi-tile" role="group" aria-label={t.label}>
          <span className="kpi-tile-head">{t.label}</span>
          <span className="kpi-value">{t.value}</span>
          <span className="kpi-hint">{t.hint}</span>
        </div>
      ))}
    </div>
  );
}

function Charts({ m, old }: { m: WeeklyMetrics; old: boolean }) {
  return (
    <div className={`chart-grid${old ? " old" : ""}`}>
      <WeekChart
        title="Gigs posted, applications and unlocks"
        note="Per week, Monday to Sunday India time"
        weeks={m.weeks}
        series={[
          { label: "Gigs posted", color: "var(--chart-1)", value: (w) => w.jobs_posted },
          { label: "Applications", color: "var(--chart-2)", value: (w) => w.applications },
          { label: "Unlocks", color: "var(--chart-3)", value: (w) => w.unlocks },
        ]}
      />
      <WeekChart
        title="Revenue per week"
        note="Unlock fees, boosts and worker plan, before refunds"
        weeks={m.weeks}
        stacked
        format={(v) => `₹${v.toLocaleString("en-IN")}`}
        series={[
          { label: "Unlocks", color: "var(--chart-1)", value: (w) => w.unlock_paid_paise / 100 },
          { label: "Boosts", color: "var(--chart-2)", value: (w) => w.boost_paid_paise / 100 },
          { label: "Plan", color: "var(--chart-3)", value: (w) => w.plan_paid_paise / 100 },
        ]}
      />
      <WeekChart
        title="New sign-ups"
        note="By role, per week"
        weeks={m.weeks}
        series={[
          { label: "Workers", color: "var(--chart-1)", value: (w) => w.new_freelancers },
          { label: "Clients", color: "var(--chart-2)", value: (w) => w.new_clients },
        ]}
      />
      <Funnel m={m} />
    </div>
  );
}

function Funnel({ m }: { m: WeeklyMetrics }) {
  const now = currentWeek(m.weeks);
  if (!now) return null;
  const steps: Array<[string, number]> = [
    ["Applications", now.applications],
    ["Hires", now.hires],
    ["Unlocks", now.unlocks],
  ];
  const most = Math.max(1, ...steps.map(([, n]) => n));
  const before = m.weeks.find((w) => !w.partial && w !== now);
  return (
    <section className="card section" aria-label="This week's funnel">
      <div className="chart-head">
        <div>
          <h2>{now.partial ? "This week's funnel" : "Latest week's funnel"}</h2>
          <span>
            Week of {weekLabel(now.week_start)}
            {now.partial && ", so far"}
          </span>
        </div>
      </div>
      <dl className="funnel">
        {steps.map(([name, n]) => (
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
      <dl className="funnel-rates">
        <div>
          <dt>Unlock → completed</dt>
          <dd>
            <strong>{pctText(now.unlock_to_hire_pct)}</strong>
            {before && `${pctText(before.unlock_to_hire_pct)} in the week before`}
          </dd>
        </div>
        <div>
          <dt>No-show rate</dt>
          <dd>
            <strong>{pctText(now.no_show_rate_pct)}</strong>
            {before && `${pctText(before.no_show_rate_pct)} in the week before`}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function WeeksTable({ m }: { m: WeeklyMetrics }) {
  return (
    <div className="panel table-scroll">
      <table className="table" aria-label="Weekly metrics">
        <thead>
          <tr>
            <th>Week of</th>
            <th>New workers</th>
            <th>New clients</th>
            <th>Gigs posted</th>
            <th>Applications</th>
            <th>Hires</th>
            <th>Unlocks</th>
            <th>Unlock → completed</th>
            <th>Median response</th>
            <th>No-show rate</th>
            <th>Revenue (unlock + boost + plan)</th>
          </tr>
        </thead>
        <tbody>
          {m.weeks.map((w) => (
            <tr key={w.week_start}>
              <td>
                {weekLabel(w.week_start)} {w.partial && <StatusBadge label="so far" tone="amber" />}
              </td>
              <td className="mono">{w.new_freelancers}</td>
              <td className="mono">{w.new_clients}</td>
              <td className="mono">{w.jobs_posted}</td>
              <td className="mono">{w.applications}</td>
              <td className="mono">{w.hires}</td>
              <td className="mono">{w.unlocks}</td>
              <td className="mono">{pctText(w.unlock_to_hire_pct)}</td>
              <td className="mono">{minutesText(w.median_response_minutes)}</td>
              <td className="mono" title={`${w.no_shows} of ${w.finished}`}>
                {pctText(w.no_show_rate_pct)}
              </td>
              <td className="mono">
                {moneyText(w.unlock_paid_paise)} + {moneyText(w.boost_paid_paise)} + {moneyText(w.plan_paid_paise)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CohortTable({ title, list }: { title: string; list: Cohort[] }) {
  return (
    <Section title={title}>
      <div className="table-scroll">
        <table className="table" aria-label={title}>
          <thead>
            <tr>
              <th>Joined week of</th>
              <th>People</th>
              <th>Week 1</th>
              <th>Week 2</th>
              <th>Week 3</th>
              <th>Week 4</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.week_start}>
                <td>{weekLabel(c.week_start)}</td>
                <td className="mono">{c.size}</td>
                {c.retention_pct.map((p, i) => (
                  <td key={i} className="mono">
                    {c.size === 0 ? "—" : pctText(p)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
