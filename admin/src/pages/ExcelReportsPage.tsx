import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { DownloadExcel } from "../components/DownloadExcel";
import { PageTitle } from "../components/PageTitle";
import { dayProblem, filterFor, istToday, periods, REPORT_TEXT } from "./excel/logic";
import { label } from "./users/logic";

/**
 * Excel downloads (owner, 29 Dec 2026): pick a report, narrow it, save it. The choices live in the
 * URL, so the "Excel" links on other pages open it already filled in.
 */
export function ExcelReportsPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [params, setParams] = useSearchParams();
  const reports = useQuery({ queryKey: ["admin", "excel"], queryFn: gigssyWebApi.listExcelReports, enabled: isAdmin });
  const meta = useQuery({ queryKey: ["meta"], queryFn: gigssyWebApi.getMeta, enabled: isAdmin });
  const categories = useQuery({
    queryKey: ["admin", "categories"],
    queryFn: gigssyWebApi.getCategories,
    enabled: isAdmin,
  });

  const title = (
    <PageTitle icon={FileSpreadsheet} title="Excel reports">
      Download records as an Excel file. Mobile numbers and emails are in full, so share a file only with who needs it. Each
      download is written to the audit log.
    </PageTitle>
  );
  if (!isAdmin) {
    return (
      <div style={{ display: "grid", gap: "1rem" }}>
        {title}
        <p role="alert">Only admins can download reports.</p>
      </div>
    );
  }
  if (reports.isError) {
    return (
      <div style={{ display: "grid", gap: "1rem" }}>
        {title}
        <p role="alert">{reports.error instanceof ApiError ? reports.error.message : "Can't reach the Gigssy API."}</p>
      </div>
    );
  }
  if (!reports.data) return <p>Loading reports…</p>;

  const report = reports.data.find((r) => r.kind === params.get("report")) ?? reports.data[0];
  const filter = filterFor(report, params);
  const problem = dayProblem(filter);
  const set = (next: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  };
  const has = (name: (typeof report.filters)[number]) => report.filters.includes(name);

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      {title}

      <fieldset className="choice-cards excel-choices">
        <legend>What do you need?</legend>
        {reports.data.map((r) => (
          <label key={r.kind}>
            <input type="radio" name="report" checked={r === report} onChange={() => set({ report: r.kind, status: "" })} />
            <span>
              <strong>{REPORT_TEXT[r.kind].title}</strong>
              <br />
              <small>{REPORT_TEXT[r.kind].hint}</small>
            </span>
          </label>
        ))}
      </fieldset>

      <section className="panel" aria-label="Filters">
        <div className="panel-bar">
          <span className="segmented" role="group" aria-label="Period">
            {periods(istToday()).map((p) => (
              <button
                key={p.label}
                type="button"
                aria-pressed={(filter.first_day ?? "") === p.first_day && (filter.last_day ?? "") === p.last_day}
                onClick={() => set({ first_day: p.first_day, last_day: p.last_day })}
              >
                {p.label}
              </button>
            ))}
          </span>
        </div>
        <div className="panel-bar audit-filters excel-filters">
          <label>
            {report.date_label} from
            <input type="date" value={filter.first_day ?? ""} onChange={(e) => set({ first_day: e.target.value })} />
          </label>
          <label>
            {report.date_label} to
            <input type="date" value={filter.last_day ?? ""} onChange={(e) => set({ last_day: e.target.value })} />
          </label>
          {has("status") && report.statuses.length > 0 && (
            <label>
              Status
              <select value={filter.status ?? ""} onChange={(e) => set({ status: e.target.value })}>
                <option value="">Any</option>
                {report.statuses.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {has("city") && (
            <label>
              City
              <select value={filter.city ?? ""} onChange={(e) => set({ city: e.target.value })}>
                <option value="">{meta.isError ? "All (list didn't load)" : "All"}</option>
                {meta.data?.cities.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {has("category") && (
            <label>
              {report.kind === "users" ? "Skill" : "Category"}
              <select value={filter.category ?? ""} onChange={(e) => set({ category: e.target.value })}>
                <option value="">{categories.isError ? "All (list didn't load)" : "All"}</option>
                {categories.data?.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {filter.user_id && (
          <p className="panel-line">
            Only <Link to={`/admin/users/${encodeURIComponent(filter.user_id)}`}>one person</Link>.{" "}
            <button type="button" className="btn btn-outline" onClick={() => set({ user_id: "" })}>
              Show everyone
            </button>
          </p>
        )}
        <div className="panel-foot">
          <span>{problem ?? "For one person's records, open them in Users and press “Download records”."}</span>
          {/* another report or filter: the last "Saved 12 rows" no longer fits */}
          <DownloadExcel
            key={JSON.stringify([report.kind, filter])}
            kind={report.kind}
            filter={filter}
            label={`Download ${REPORT_TEXT[report.kind].title.toLowerCase()}`}
            primary
            disabled={!!problem}
          />
        </div>
      </section>
    </div>
  );
}
