import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Briefcase, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelLink } from "../components/ExcelLink";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { JOB_STATUSES, isJobStatus, jobTone, showingLine, totalCount } from "./jobs/logic";
import { label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can see jobs.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** Staff Jobs list (F2.7): status filter + title/area search, both kept in the URL. */
export function JobsPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [params, setParams] = useSearchParams();
  const status = isJobStatus(params.get("status")) ? params.get("status")! : "";
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]); // Back, or the search bar on top, changed the address

  const jobs = useInfiniteQuery({
    queryKey: ["admin", "jobs", status, q],
    queryFn: ({ pageParam }) =>
      gigssyWebApi.listAdminJobs({ status: status || undefined, q: q || undefined, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });

  const setFilter = (next: { status?: string; q?: string }) => {
    const p: Record<string, string> = {};
    const s = next.status ?? status;
    const text = next.q ?? q;
    if (s) p.status = s;
    if (text) p.q = text;
    setParams(p);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFilter({ q: draft.trim() });
  };

  const rows = jobs.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = jobs.data?.pages[0]?.status_counts ?? {};

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <PageTitle icon={Briefcase} title="Jobs">
        Every gig posted in the pilot. Open one for its applicants, history and staff actions.
      </PageTitle>

      <div className="panel">
        <div className="tabs" role="group" aria-label="Status">
          {["", ...JOB_STATUSES].map((s) => (
            <button key={s} type="button" className="tab" aria-pressed={status === s} onClick={() => setFilter({ status: s })}>
              {s ? label(s) : "All"}
              {jobs.data && <span className="tab-count mono">{s ? (counts[s] ?? 0) : totalCount(counts)}</span>}
            </button>
          ))}
        </div>

        <div className="panel-bar">
          <form className="panel-search" onSubmit={submit} role="search" aria-label="Jobs">
            <input
              type="search"
              aria-label="Title or area"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="Title or area, e.g. Indiranagar"
            />
            <button type="submit" className="btn btn-primary">
              <Search size={16} /> Search
            </button>
            {q && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setDraft("");
                  setFilter({ q: "" });
                }}
              >
                Clear
              </button>
            )}
          </form>
          {isAdmin && <ExcelLink report="jobs" status={status || undefined} />}
          <span>newest first</span>
        </div>

        {jobs.isError ? (
          <p role="alert" className="panel-line">
            {describeError(jobs.error)}
          </p>
        ) : jobs.isLoading ? (
          <p className="panel-line">Loading jobs…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">
            {q || status ? "No job matches these filters." : "No jobs have been posted yet."}
          </p>
        ) : (
          <>
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Gig</th>
                    <th>Status</th>
                    <th>Area</th>
                    <th>Client</th>
                    <th className="num">Filled</th>
                    <th className="num">Applied</th>
                    <th>Starts</th>
                    <th>Posted</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((j) => (
                    <tr key={j.job_id}>
                      <td>
                        <Link to={`/admin/jobs/${j.job_id}`} style={{ fontWeight: 600 }}>
                          {j.title}
                        </Link>
                        <div className="split-row-sub">{label(j.category)}</div>
                      </td>
                      <td>
                        <StatusBadge label={label(j.status)} tone={jobTone(j.status)} />
                      </td>
                      <td>{j.area_label}</td>
                      <td>
                        <Link to={`/admin/users/${j.client_id}`}>{j.client_name ?? "Client"}</Link>
                      </td>
                      <td className="num mono">
                        {j.filled_slots}/{j.slots}
                      </td>
                      <td className="num mono">{j.applications_count}</td>
                      <td className="mono">{when(j.starts_at)}</td>
                      <td className="mono">{when(j.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="panel-foot">
              <span>{showingLine(rows.length, status ? (counts[status] ?? 0) : totalCount(counts), !!q, jobs.hasNextPage)}</span>
              {jobs.hasNextPage && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={jobs.isFetchingNextPage}
                  onClick={() => void jobs.fetchNextPage()}
                >
                  {jobs.isFetchingNextPage ? "Loading…" : "Load more"}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
