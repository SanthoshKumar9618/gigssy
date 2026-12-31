import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { NoShowItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { DownloadExcel } from "../components/DownloadExcel";
import { initials } from "../components/initials";
import { Muted, Section } from "../components/Section";
import { ShareButton } from "../components/ShareButton";
import { StatusBadge } from "../components/StatusBadge";
import { applicationTone, jobTone, totalCount } from "./jobs/logic";
import { banLabel } from "./ops/logic";
import { orderTone } from "./payments/logic";
import { UserPlanSection } from "./plan/UserPlanSection";
import { AccountActions } from "./safety/AccountActions";
import { ContactSection } from "./users/ContactSection";
import { HoldSection } from "./users/HoldSection";
import { MessageSection } from "./users/MessageSection";
import { NotesSection } from "./users/NotesSection";
import { PublicProfileSection } from "./users/PublicProfileSection";
import { PresenceBadge } from "./users/PresenceBadge";
import { accountTone, badgeTone, day, isActiveSuspension, label, when } from "./users/logic";
import { usePresence } from "./users/usePresence";

const REPORTS_LIMIT = 100;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "No user with this id.";
    if (err.status === 403) return "Only staff can see users.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** One number about the person; "—" while it loads or when it could not be read. */
function Tile({ name, value, to }: { name: string; value: string | undefined; to?: string }) {
  const body = (
    <>
      <span className="kpi-tile-head">{name}</span>
      <span className={value === undefined ? "kpi-value quiet" : "kpi-value"}>{value ?? "—"}</span>
    </>
  );
  return to ? (
    <Link to={to} className="kpi-tile">
      {body}
    </Link>
  ) : (
    <div className="kpi-tile">{body}</div>
  );
}

/** Another person's page starts fresh: no open form, no half-written note. */
export function UserDetailPage() {
  const { userId = "" } = useParams();
  return <UserDetail key={userId} userId={userId} />;
}

/** One account for staff (F1): profile, badges, consents, suspensions and applications. */
function UserDetail({ userId }: { userId: string }) {
  const [acting, setActing] = useState(false); // the suspend / reinstate form
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const user = useQuery({
    queryKey: ["admin", "user", userId],
    queryFn: () => gigssyWebApi.getUserDetail(userId),
    enabled: !!userId,
  });
  const presence = usePresence(user.data && user.data.status !== "deleted" ? [userId] : undefined);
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

  const noShows = useQuery({
    queryKey: ["admin", "user", userId, "no-shows"],
    queryFn: () => gigssyWebApi.getNoShows({ userId }),
    enabled: user.isSuccess,
  });
  const reports = useQuery({
    queryKey: ["admin", "user", userId, "reports"],
    queryFn: () => gigssyWebApi.getReports({ userId, limit: REPORTS_LIMIT }),
    enabled: user.isSuccess,
  });

  const back = (
    <Link to="/admin/users" style={{ fontWeight: 600 }}>
      ← Users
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
  const suspended = suspensions.data?.some((s) => isActiveSuspension(s)) ?? false;
  // Every row of one kind carries the same count; no row = none counted. As a worker and as a
  // client (A6) are two counts: only the first one pauses applying.
  const counted = (kind: NoShowItem["kind"]) => noShows.data?.find((n) => n.kind === kind)?.strikes_30d ?? 0;
  const asClient = counted("client_no_show");
  const strikes = noShows.data && `${counted("no_show")}${asClient ? ` + ${asClient} as client` : ""}`;
  const banUntil = noShows.data?.find((n) => n.ban_until)?.ban_until;
  const about = encodeURIComponent(userId);

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      {back}
      <div className="detail-head">
        <span className="avatar lg" aria-hidden>
          {initials(u.display_name)}
        </span>
        <div>
          <h1>{u.display_name}</h1>
          <div className="detail-line">
            {u.status !== "deleted" && <PresenceBadge userId={userId} presence={presence} />}
            <StatusBadge label={label(u.status)} tone={accountTone(u.status)} />
            <StatusBadge label={`KYC ${label(u.kyc_status)}`} tone={badgeTone(u.kyc_status)} />
            <span>
              {u.roles.join(", ")} · joined {day(u.created_at)}
            </span>
            {isAdmin && <Link to={`/admin/audit?user=${about}`}>What staff did here</Link>}
          </div>
        </div>
        <ShareButton title={u.display_name} text={`Gigssy user: ${u.display_name} (${label(u.status)}), ${u.jobs_done} gigs done`} />
        {isAdmin && <DownloadExcel kind="all" filter={{ user_id: userId }} label="Download records" />}
        {isAdmin && suspensions.data && u.status !== "deleted" && (
          <button
            type="button"
            className={suspended ? "btn btn-outline" : "btn btn-danger-outline"}
            aria-expanded={acting}
            onClick={() => setActing(!acting)}
          >
            {acting ? "Close" : suspended ? "Reinstate…" : "Suspend…"}
          </button>
        )}
      </div>

      {acting && isAdmin && suspensions.data && (
        <Section title={suspended ? "Reinstate this account" : "Suspend this account"}>
          <AccountActions userId={userId} suspended={suspended} />
        </Section>
      )}

      <div className="kpi-grid">
        <Tile name="Gigs done" value={String(u.jobs_done)} />
        <Tile
          name={u.rating_count ? `Rating, ${u.rating_count} ${u.rating_count === 1 ? "review" : "reviews"}` : "Rating"}
          value={u.rating_avg != null ? u.rating_avg.toFixed(1) : "None yet"}
        />
        <Tile name="No-shows, 30 days" value={strikes} to={`/admin/no-shows?user=${about}`} />
        <Tile
          name="Open reports about them"
          value={reports.data && (reports.data.length === REPORTS_LIMIT ? `${REPORTS_LIMIT}+` : String(reports.data.length))}
          to={`/admin/reports?user=${about}`}
        />
      </div>

      <div className="detail-cols">
        <div className="detail-col">
          <Section title="Applications (as a worker)" aside="newest first">
            {applications.isError ? (
              <p role="alert" style={{ margin: 0 }}>{describeError(applications.error)}</p>
            ) : applications.isLoading ? (
              <Muted>Loading…</Muted>
            ) : !applications.data?.length ? (
              <Muted>No applications yet.</Muted>
            ) : (
              <div className="table-scroll">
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
              </div>
            )}
          </Section>

          <Section title="Posted jobs (as a client)" aside={posted.data && `${totalCount(posted.data.status_counts)} in total`}>
            {posted.isError ? (
              <p role="alert" style={{ margin: 0 }}>{describeError(posted.error)}</p>
            ) : posted.isLoading ? (
              <Muted>Loading…</Muted>
            ) : !posted.data?.items.length ? (
              <Muted>No jobs posted.</Muted>
            ) : (
              <>
                <div className="table-scroll">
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
                </div>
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
              <Muted>No contacts opened yet.</Muted>
            ) : (
              <>
                <div className="table-scroll">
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
                </div>
                <Link to={`/admin/orders?user=${encodeURIComponent(userId)}`}>All orders of this user →</Link>
              </>
            )}
          </Section>

          <UserPlanSection userId={userId} isAdmin={isAdmin} />

          <Section title="Consents (DPDP)">
            {u.consents.length === 0 ? (
              <Muted>No active consents.</Muted>
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Purpose</th>
                      <th>Version</th>
                      <th>Granted</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {u.consents.map((c) => (
                      <tr key={c.purpose}>
                        <td>{label(c.purpose)}</td>
                        <td className="mono">{c.version}</td>
                        <td>{when(c.granted_at)}</td>
                        <td>
                          <StatusBadge label="agreed" tone="teal" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>

        <div className="detail-col">
          <Section title="Restrictions">
            {suspensions.isError ? (
              <p role="alert" style={{ margin: 0 }}>{describeError(suspensions.error)}</p>
            ) : noShows.isError ? (
              <p role="alert" style={{ margin: 0 }}>Apply bans: {describeError(noShows.error)}</p>
            ) : null}
            {suspensions.isLoading || noShows.isLoading ? (
              <Muted>Loading…</Muted>
            ) : (
              suspensions.data?.length === 0 &&
              noShows.data &&
              !banUntil && (
                <Muted>No suspensions or apply ban. Two no-shows in 30 days pause applying for 7 days.</Muted>
              )
            )}
            {banUntil && (
              <div>
                <StatusBadge label={`Can't apply ${banLabel(banUntil)}`} tone="coral" />
              </div>
            )}
            {!!suspensions.data?.length && (
              <ul className="trail">
                {suspensions.data.map((s) => (
                  <li key={s.id}>
                    {isActiveSuspension(s) ? (
                      <StatusBadge label="suspended now" tone="coral" />
                    ) : (
                      <strong>{s.lifted_at ? `Lifted ${when(s.lifted_at)}` : "Ended"}</strong>
                    )}
                    <div>{s.reason}</div>
                    <small>
                      {when(s.starts_at)} – {s.ends_at ? when(s.ends_at) : "until lifted"} ·{" "}
                      {s.source === "auto" ? "automatic" : s.source}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {!(state.status === "authenticated" && state.me.user_id === u.user_id) && <NotesSection userId={userId} erased={u.status === "deleted"} />}

          {isAdmin && u.status !== "deleted" && u.user_id !== state.me.user_id && (
            <MessageSection userId={userId} name={u.display_name} />
          )}

          {isAdmin && <ContactSection user={u} myId={state.me.user_id} />}

          {isAdmin && <HoldSection userId={userId} myId={state.me.user_id} erased={u.status === "deleted"} />}

          {isAdmin && <PublicProfileSection user={u} myId={state.me.user_id} />}

          <Section title="Profile">
            <dl className="fact-list">
              <dt>Mobile</dt>
              <dd className="mono">{u.phone ? <a href={`tel:${u.phone}`}>{u.phone}</a> : u.phone_masked}</dd>
              {isAdmin && (
                <>
                  <dt>Email</dt>
                  <dd>{u.email ? <a href={`mailto:${u.email}`}>{u.email}</a> : "None"}</dd>
                </>
              )}
              <dt>Name on ID</dt>
              <dd>{u.verified_name ?? "Not known (only a DigiLocker check gives it)"}</dd>
              <dt>Home city</dt>
              <dd>{u.home_city_code ?? "Not set yet"}</dd>
              <dt>Skills</dt>
              <dd>{u.skills.length ? u.skills.map(label).join(", ") : "None (alerts for every category)"}</dd>
              <dt>Push devices</dt>
              <dd>{u.devices}</dd>
              <dt>User ID</dt>
              <dd className="mono">{u.user_id}</dd>
            </dl>
          </Section>
        </div>
      </div>
    </div>
  );
}
