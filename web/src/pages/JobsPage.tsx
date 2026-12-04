import { useState } from "react";
import type { FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, gigssyWebApi } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { JOB_STATUSES, isJobStatus, jobTone, totalCount } from "./jobs/logic";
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
  const [params, setParams] = useSearchParams();
  const status = isJobStatus(params.get("status")) ? params.get("status")! : "";
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);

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
      <div>
        <h1 style={{ marginBottom: "0.25rem" }}>Jobs</h1>
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
          Every gig posted in the pilot. Filter by status or search a title or area.
        </p>
      </div>

      <div className="card" style={{ display: "grid", gap: "0.75rem" }}>
        <div role="group" aria-label="Status" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn ${status === "" ? "btn-primary" : "btn-outline"}`}
            aria-pressed={status === ""}
            onClick={() => setFilter({ status: "" })}
          >
            All{jobs.data ? ` (${totalCount(counts)})` : ""}
          </button>
          {JOB_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn ${status === s ? "btn-primary" : "btn-outline"}`}
              aria-pressed={status === s}
              onClick={() => setFilter({ status: s })}
            >
              {label(s)}
              {jobs.data ? ` (${counts[s] ?? 0})` : ""}
            </button>
          ))}
        </div>
        <form onSubmit={submit} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <input
            id="job-search"
            aria-label="Title or area"
            style={{
              flex: "1 1 260px",
              padding: "0.6rem",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-border)",
            }}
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
      </div>

      <div className="card" style={{ overflowX: "auto" }}>
        {jobs.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(jobs.error)}
          </p>
        ) : jobs.isLoading ? (
          <p style={{ margin: 0 }}>Loading jobs…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            {q || status ? "No job matches these filters." : "No jobs have been posted yet."}
          </p>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Status</th>
                  <th>Area</th>
                  <th>Client</th>
                  <th>Slots</th>
                  <th>Applied</th>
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
                      <div style={{ color: "var(--color-ink-muted)", fontSize: "0.85em" }}>{label(j.category)}</div>
                    </td>
                    <td>
                      <StatusBadge label={label(j.status)} tone={jobTone(j.status)} />
                    </td>
                    <td>{j.area_label}</td>
                    <td>
                      <Link to={`/admin/users/${j.client_id}`}>{j.client_name ?? "Client"}</Link>
                    </td>
                    <td>
                      {j.filled_slots}/{j.slots}
                    </td>
                    <td>{j.applications_count}</td>
                    <td>{when(j.starts_at)}</td>
                    <td>{when(j.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {jobs.hasNextPage && (
              <button
                type="button"
                className="btn btn-outline"
                style={{ marginTop: "0.75rem" }}
                disabled={jobs.isFetchingNextPage}
                onClick={() => void jobs.fetchNextPage()}
              >
                {jobs.isFetchingNextPage ? "Loading…" : "Load more"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
