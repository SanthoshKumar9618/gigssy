import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { initials } from "../components/initials";
import { StatusBadge } from "../components/StatusBadge";
import { applicationTone, jobTone, totalCount } from "./jobs/logic";
import { orderTone } from "./payments/logic";
import { UserPlanSection } from "./plan/UserPlanSection";
import { AccountActions } from "./safety/AccountActions";
import { accountTone, badgeTone, isActiveSuspension, label, when } from "./users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "No user with this id.";
    if (err.status === 403) return "Only staff can see users.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card" style={{ display: "grid", gap: "0.75rem", overflowX: "auto" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{title}</h2>
      {children}
    </section>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{children}</p>;
}

/** One account for staff (F1): profile, badges, consents, suspensions and applications. */
export function UserDetailPage() {
  const { userId = "" } = useParams();
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const user = useQuery({
    queryKey: ["admin", "user", userId],
    queryFn: () => gigssyWebApi.getUserDetail(userId),
    enabled: !!userId,
  });
  const suspensions = useQuery({
    queryKey: ["admin", "user", userId, "suspensions"],
    queryFn: () => gigssyWebApi.getUserSuspensions(userId),
    enabled: user.isSuccess,
  });
  const applications = useQuery({
    queryKey: ["admin", "user", userId, "applications"],
    queryFn: () => gigssyWebApi.getUserApplications(userId),
    enabled: user.isSuccess,
  });
  // First page only (50, newest first); the full list is one click away on the Jobs page.
  const posted = useQuery({
    queryKey: ["admin", "user", userId, "posted-jobs"],
    queryFn: () => gigssyWebApi.listAdminJobs({ clientId: userId }),
    enabled: user.isSuccess,
  });

  const unlocks = useQuery({
    queryKey: ["admin", "user", userId, "unlocks"],
    queryFn: () => gigssyWebApi.listUserUnlocks(userId),
    enabled: user.isSuccess,
  });

  const back = (
    <Link to=".." relative="path" style={{ color: "var(--color-ink-muted)" }}>
      ← Back to search
    </Link>
  );

  if (user.isLoading) return <p>Loading user…</p>;
  if (user.isError || !user.data) {
    return (
      <div style={{ display: "grid", gap: "1rem" }}>
        {back}
        <p role="alert">{describeError(user.error)}</p>
      </div>
    );
  }

  const u = user.data;
  const rating = u.rating_avg != null ? `★ ${u.rating_avg.toFixed(1)} (${u.rating_count})` : "No ratings yet";

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      {back}
      <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
        <span className="avatar lg" aria-hidden>
          {initials(u.display_name)}
        </span>
        <div style={{ flex: "1 1 300px", minWidth: 0 }}>
          <h1 style={{ marginBottom: "0.35rem" }}>{u.display_name}</h1>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            <StatusBadge label={label(u.status)} tone={accountTone(u.status)} />
            <StatusBadge label={`KYC ${label(u.kyc_status)}`} tone={badgeTone(u.kyc_status)} />
            <StatusBadge label={`Police ${label(u.police_status)}`} tone={badgeTone(u.police_status)} />
            <span className="mono" style={{ color: "var(--color-ink-muted)" }} title={u.user_id}>
              {u.user_id}
            </span>
          </div>
        </div>
      </div>

      <Section title="Profile">
        <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "0.4rem 1.25rem", margin: 0 }}>
          <dt>Mobile</dt>
          <dd className="mono" style={{ margin: 0 }}>{u.phone_masked}</dd>
          <dt>Home city</dt>
          <dd style={{ margin: 0 }}>{u.home_city_code ?? "Not set yet"}</dd>
          <dt>Roles</dt>
          <dd style={{ margin: 0 }}>{u.roles.join(", ")}</dd>
          <dt>Skills</dt>
          <dd style={{ margin: 0 }}>{u.skills.length ? u.skills.map(label).join(", ") : "None (alerts for every category)"}</dd>
          <dt>Rating</dt>
          <dd style={{ margin: 0 }}>{rating}</dd>
          <dt>Gigs done</dt>
          <dd style={{ margin: 0 }}>{u.jobs_done}</dd>
          <dt>Push devices</dt>
          <dd style={{ margin: 0 }}>{u.devices}</dd>
          <dt>Joined</dt>
          <dd style={{ margin: 0 }}>{when(u.created_at)}</dd>
        </dl>
      </Section>

      <Section title="Consents (DPDP)">
        {u.consents.length === 0 ? (
          <Muted>No active consents.</Muted>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Purpose</th>
                <th>Version</th>
                <th>Granted</th>
              </tr>
            </thead>
            <tbody>
              {u.consents.map((c) => (
                <tr key={c.purpose}>
                  <td>{label(c.purpose)}</td>
                  <td className="mono">{c.version}</td>
                  <td>{when(c.granted_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Suspensions">
        {suspensions.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(suspensions.error)}</p>
        ) : suspensions.isLoading ? (
          <Muted>Loading…</Muted>
        ) : !suspensions.data?.length ? (
          <Muted>Never suspended.</Muted>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Ends</th>
                <th>Source</th>
                <th>Reason</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {suspensions.data.map((s) => (
                <tr key={s.id}>
                  <td>{when(s.starts_at)}</td>
                  <td>{s.ends_at ? when(s.ends_at) : "Until lifted"}</td>
                  <td>{s.source}</td>
                  <td style={{ maxWidth: 360 }}>{s.reason}</td>
                  <td>
                    {isActiveSuspension(s) ? (
                      <StatusBadge label="active" tone="coral" />
                    ) : (
                      <StatusBadge label={s.lifted_at ? `lifted ${when(s.lifted_at)}` : "ended"} tone="ink" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isAdmin && suspensions.data && u.status !== "deleted" && (
          <AccountActions
            key={userId}
            userId={userId}
            suspended={suspensions.data.some((s) => isActiveSuspension(s))}
          />
        )}
        <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
          <Link to={`/admin/reports?user=${encodeURIComponent(userId)}`}>Reports about this user →</Link>
          <Link to={`/admin/no-shows?user=${encodeURIComponent(userId)}`}>No-shows →</Link>
        </div>
      </Section>

      <Section
        title={`Posted jobs (as a client)${posted.data ? ` · ${totalCount(posted.data.status_counts)}` : ""}`}
      >
        {posted.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(posted.error)}</p>
        ) : posted.isLoading ? (
          <Muted>Loading…</Muted>
        ) : !posted.data?.items.length ? (
          <Muted>No jobs posted.</Muted>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Posted</th>
                  <th>Gig</th>
                  <th>Status</th>
                  <th>Slots</th>
                  <th>Applied</th>
                  <th>Starts</th>
                </tr>
              </thead>
              <tbody>
                {posted.data.items.map((j) => (
                  <tr key={j.job_id}>
                    <td>{when(j.created_at)}</td>
                    <td>
                      <Link to={`/admin/jobs/${j.job_id}`}>{j.title}</Link>
                    </td>
                    <td>
                      <StatusBadge label={label(j.status)} tone={jobTone(j.status)} />
                    </td>
                    <td>
                      {j.filled_slots}/{j.slots}
                    </td>
                    <td>{j.applications_count}</td>
                    <td>{when(j.starts_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {posted.data.next_cursor && <Muted>Showing the newest 50.</Muted>}
          </>
        )}
      </Section>

      <Section title="Unlocks (as a worker)">
        {unlocks.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(unlocks.error)}</p>
        ) : unlocks.isLoading ? (
          <Muted>Loading…</Muted>
        ) : !unlocks.data?.length ? (
          <Muted>No contact unlocks paid.</Muted>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Unlocked</th>
                  <th>Gig</th>
                  <th>Paid</th>
                  <th>Order</th>
                </tr>
              </thead>
              <tbody>
                {unlocks.data.map((u) => (
                  <tr key={u.unlock_id}>
                    <td>{when(u.granted_at)}</td>
                    <td>
                      <Link to={`/admin/jobs/${u.job_id}`}>Open gig</Link>
                    </td>
                    <td className="mono">{formatPaise(u.amount_paise)}</td>
                    <td>
                      <StatusBadge label={label(u.order_status)} tone={orderTone(u.order_status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Link to={`/admin/orders?user=${encodeURIComponent(userId)}`}>All orders of this user →</Link>
          </>
        )}
      </Section>

      <UserPlanSection userId={userId} isAdmin={isAdmin} />

      <Section title="Applications (as a worker)">
        {applications.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(applications.error)}</p>
        ) : applications.isLoading ? (
          <Muted>Loading…</Muted>
        ) : !applications.data?.length ? (
          <Muted>No applications yet.</Muted>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Applied</th>
                <th>Gig</th>
                <th>Gig status</th>
                <th>Application</th>
                <th>Decided</th>
              </tr>
            </thead>
            <tbody>
              {applications.data.map((a) => (
                <tr key={a.application_id}>
                  <td>{when(a.applied_at)}</td>
                  <td>
                    <Link to={`/admin/jobs/${a.job_id}`}>{a.job_title}</Link>
                  </td>
                  <td>
                    <StatusBadge label={label(a.job_status)} tone={jobTone(a.job_status)} />
                  </td>
                  <td>
                    <StatusBadge label={label(a.status)} tone={applicationTone(a.status)} />
                  </td>
                  <td>{when(a.decided_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
