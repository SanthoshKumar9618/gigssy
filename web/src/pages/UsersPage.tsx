import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Users } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { accountTone, badgeTone, describeQuery, label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only staff can search users.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** Staff user lookup (F1). The query lives in the URL, so Back from a user keeps the results. */
export function UsersPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]); // Back, or the search bar on top, changed the address
  const check = describeQuery(draft);

  const results = useQuery({
    queryKey: ["admin", "users", q],
    queryFn: () => gigssyWebApi.searchUsers(q),
    enabled: describeQuery(q).ok,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (check.ok) setParams({ q: draft.trim() });
  };

  const rows = results.data ?? [];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <PageTitle icon={Users} title="Users">
        Find an account by its full mobile number or part of the name. Numbers are only ever
        shown masked.
      </PageTitle>

      <form className="card" onSubmit={submit} style={{ display: "grid", gap: "0.5rem" }}>
        <label htmlFor="user-search" style={{ fontWeight: 600 }}>
          Mobile number or name
        </label>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <input
            id="user-search"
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
            placeholder="98765 43210 or Asha"
          />
          <button type="submit" className="btn btn-primary" disabled={!check.ok}>
            <Search size={16} /> Search
          </button>
        </div>
        <small style={{ color: "var(--color-ink-muted)" }}>{check.hint}</small>
      </form>

      {q && (
        <div className="card" style={{ overflowX: "auto" }}>
          {results.isError ? (
            <p role="alert" style={{ margin: 0 }}>
              {describeError(results.error)}
            </p>
          ) : results.isLoading ? (
            <p style={{ margin: 0 }}>Searching…</p>
          ) : rows.length === 0 ? (
            <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>No account matches “{q}”.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th>Account</th>
                  <th>KYC</th>
                  <th>Police</th>
                  <th>Roles</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.user_id}>
                    <td>
                      <Link to={`/admin/users/${u.user_id}`} style={{ fontWeight: 600 }}>
                        {u.display_name}
                      </Link>
                    </td>
                    <td className="mono">{u.phone_masked}</td>
                    <td>
                      <StatusBadge label={label(u.status)} tone={accountTone(u.status)} />
                    </td>
                    <td>
                      <StatusBadge label={label(u.kyc_status)} tone={badgeTone(u.kyc_status)} />
                    </td>
                    <td>
                      <StatusBadge label={label(u.police_status)} tone={badgeTone(u.police_status)} />
                    </td>
                    <td>{u.roles.join(", ")}</td>
                    <td>{when(u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
