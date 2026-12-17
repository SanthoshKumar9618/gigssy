import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartColumn, Download, RefreshCw } from "lucide-react";
import { ApiError, gigssyWebApi } from "../api/client";
import type { Cohort, WeeklyMetrics } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import {
  WEEK_CHOICES,
  cohortCsv,
  csvName,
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

function download(name: string, csv: string) {
  // BOM so Excel opens ₹ and Kannada names as UTF-8
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * F5.3: the weekly pilot numbers (unlock-to-hire, median response, no-show rate, growth,
 * money) and signup cohorts, with CSV downloads for investor updates. Counts only: no names.
 */
export function MetricsPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [weeks, setWeeks] = useState<number>(12);
  const q = useQuery({
    queryKey: ["admin", "metrics", weeks],
    queryFn: () => gigssyWebApi.getWeeklyMetrics(weeks),
    enabled: isAdmin,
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
  const full = m ? fullWeeksWithData(m.weeks) : 0;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={ChartColumn} title="Weekly metrics">
          Pilot numbers per week (Monday to Sunday, India time). Counts only, no personal data, so the CSV is safe to
          share in an investor update.
        </PageTitle>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <label>
            Weeks{" "}
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} style={{ padding: "0.4rem" }}>
              {WEEK_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-outline" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn-teal"
            disabled={!m}
            onClick={() => m && download(csvName("weekly", m.generated_at), weeklyCsv(m))}
          >
            <Download size={16} /> Weekly CSV
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!m}
            onClick={() => m && download(csvName("cohorts", m.generated_at), cohortCsv(m))}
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
          <p style={{ margin: 0 }}>
            <StatusBadge
              label={full >= 8 ? `${full} full weeks with data` : `${full} of 8 full weeks with data`}
              tone={full >= 8 ? "teal" : "amber"}
            />{" "}
            <span style={{ color: "var(--color-ink-muted)" }}>
              The seed-round goal needs 8 weeks of unlock-to-hire, response time and no-show rate. Generated {when(m.generated_at)}.
            </span>
          </p>
          <WeeksTable m={m} />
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

function WeeksTable({ m }: { m: WeeklyMetrics }) {
  return (
    <div className="card" style={{ overflowX: "auto" }}>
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
    <section className="card" style={{ overflowX: "auto" }}>
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1rem" }}>{title}</h2>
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
    </section>
  );
}
