import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search, Users } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelLink } from "../components/ExcelLink";
import { ListTabs } from "../components/ListTabs";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { initials } from "../components/initials";
import { PresenceBadge } from "./users/PresenceBadge";
import { accountTone, badgeTone, day, describeQuery, label, tabFilter, userTabs } from "./users/logic";
import { usePresence } from "./users/usePresence";

const LIMIT = 50;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can search users.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** Every account, newest first (F1 search on top). Search and tab live in the URL, so Back keeps them. */
export function UsersPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]); // Back, or the search bar on top, changed the address
  const check = describeQuery(draft);
  const searchable = q === "" || describeQuery(q).ok;
  const tabs = userTabs(isAdmin);
  const tab = tabs.find((t) => t.value === params.get("status")) ?? tabs[0];
  const { status, online } = tabFilter(tab.value);

  const results = useInfiniteQuery({
    queryKey: ["admin", "users", "list", tab.value, q],
    queryFn: ({ pageParam }) =>
      gigssyWebApi.listUsers({
        q: q || undefined,
        status,
        online,
        limit: LIMIT,
        offset: pageParam,
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length === LIMIT ? pages.length * LIMIT : undefined),
    enabled: searchable,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (check.ok) show(tab.value, draft.trim());
  };
  const show = (status: string, text: string) =>
    setParams({ ...(status !== "all" ? { status } : {}), ...(text ? { q: text } : {}) });

  // An account made between two pages moves a row to the next one: show it once.
  const rows = [...new Map(results.data?.pages.flat().map((u) => [u.user_id, u])).values()];
  const presence = usePresence(results.data && rows.map((u) => u.user_id));

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <PageTitle icon={Users} title="Users">
        Every account, newest first. Find one by the full mobile number, the full email or part of the name.{" "}
        {isAdmin
          ? "You see numbers and emails in full; each view is written to the audit log."
          : "Only admins see full numbers and emails."}
      </PageTitle>

      <div className="panel">
        <ListTabs
          tabs={tabs}
          value={tab.value}
          count={results.data && `${rows.length}${results.hasNextPage ? "+" : ""}`}
          onChange={(next) => show(next, q)}
          onShowEveryone={() => undefined}
        />
        <div className="panel-bar">
          <form className="panel-search" onSubmit={submit} role="search" aria-label="Users">
            <input
              type="search"
              aria-label="Mobile number, email or name"
              aria-describedby="user-search-hint"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="98765 43210, asha@example.com or Asha"
            />
            <button type="submit" className="btn btn-primary" disabled={!check.ok}>
              <Search size={16} /> Search
            </button>
            {q && (
              <button type="button" className="btn btn-outline" onClick={() => show(tab.value, "")}>
                Clear
              </button>
            )}
          </form>
          {isAdmin && online === undefined && <ExcelLink report="users" status={status} />}
          {/* By hand: every look at this list is written to the audit log. The badges follow by themselves. */}
          {online !== undefined && (
            <button type="button" className="btn btn-outline" disabled={results.isFetching} onClick={() => void results.refetch()}>
              {results.isFetching ? "Loading…" : "Refresh"}
            </button>
          )}
          {presence.onlineNow !== undefined && (
            <span className="presence">
              <span className="presence-pill on">{presence.onlineNow} online now</span>
            </span>
          )}
          {results.data && (
            <span>
              {results.hasNextPage ? `First ${rows.length} users` : `${rows.length} ${rows.length === 1 ? "user" : "users"}`}
            </span>
          )}
        </div>
        <p id="user-search-hint" className="panel-line" hidden={draft.trim() === ""}>
          {check.hint}
        </p>

        {!searchable ? null : results.isError ? (
          <p role="alert" className="panel-line">
            {describeError(results.error)}
          </p>
        ) : results.isLoading ? (
          <p className="panel-line">Loading users…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{q ? `No account matches “${q}”.` : tab.empty}</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mobile</th>
                  {isAdmin && <th>Email</th>}
                  <th>App</th>
                  <th>Account</th>
                  <th>KYC</th>
                  <th>Roles</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.user_id}>
                    <td>
                      <Link to={`/admin/users/${u.user_id}`} className="person-link">
                        <span className="avatar sm" aria-hidden>
                          {initials(u.display_name)}
                        </span>
                        {u.display_name}
                      </Link>
                    </td>
                    <td className="mono">{u.phone ?? u.phone_masked}</td>
                    {isAdmin && <td>{u.email ?? "—"}</td>}
                    <td>{u.status === "deleted" ? "—" : <PresenceBadge userId={u.user_id} presence={presence} />}</td>
                    <td>
                      <StatusBadge label={label(u.status)} tone={accountTone(u.status)} />
                    </td>
                    <td>
                      <StatusBadge label={label(u.kyc_status)} tone={badgeTone(u.kyc_status)} />
                    </td>
                    <td>{u.roles.join(", ")}</td>
                    <td className="mono">{day(u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {results.hasNextPage && (
          <div className="panel-foot">
            <span>Showing {rows.length}</span>
            <button
              type="button"
              className="btn btn-outline"
              disabled={results.isFetchingNextPage}
              onClick={() => void results.fetchNextPage()}
            >
              {results.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
