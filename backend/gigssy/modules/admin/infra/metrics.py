"""F5.3: weekly pilot metrics and signup cohorts, for the ops view and investor updates.

The seed-round exit criteria (doc 10) ask for unlock-to-hire, median response time and the
no-show rate, tracked weekly with at least 8 weeks of data. Like ``kpis.py`` this is one
read-only report across module schemas: it never writes and no module's rules depend on it.

Weeks are Indian calendar weeks (Monday 00:00 IST), so a week means the same to staff and to
the numbers. Only counts, sums and medians leave the database: no names, phones or ids, so
the export is safe to paste into an investor update.

Definitions (also shown in the console):
* hires: applications the client accepted that week (decided_at in the week, status went on
  to accepted / unlocked / completed / no_show).
* unlock-to-hire: of the contacts unlocked that week, % whose gig was completed.
* median response: minutes from applying to the client's accept or decline, for applications
  made that week (withdrawn ones don't count: the client never answered them).
* no-show rate: counted (not voided) no-shows / (completed + no-show) for gigs that ended
  that week.
* cohorts: people who became freelancers (or clients) in a week; for each later week k
  (1-4), the % who applied (or posted a gig) in it. None while week k hasn't ended.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

COHORT_WEEKS = 4  # retention columns: weeks 1..4 after the signup week

_WEEKS = """
weeks AS (
  SELECT ws::date AS week_start,
         ws AT TIME ZONE 'Asia/Kolkata' AS start,
         (ws + interval '7 days') AT TIME ZONE 'Asia/Kolkata' AS stop
  FROM generate_series(
         date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - (:weeks - 1) * interval '7 days',
         date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata'),
         interval '7 days') AS ws
)"""

# One pass per table: each row is put in its IST week (``wk``) once, then joined to the week
# list. (The first version ran ~13 subqueries per week and hit the 3 s statement timeout on
# the shared test DB; this reads every table once.)
_WK = "date_trunc('week', {col} AT TIME ZONE 'Asia/Kolkata')::date"

_WEEKLY_SQL = (
    "WITH"
    + _WEEKS
    + f""",
win AS (SELECT min(start) AS lo, max(stop) AS hi FROM weeks),
roles AS (
  SELECT {_WK.format(col="r.granted_at")} AS wk,
         count(*) FILTER (WHERE r.role = 'freelancer') AS new_freelancers,
         count(*) FILTER (WHERE r.role = 'client') AS new_clients
  FROM identity.user_roles r, win
  WHERE r.granted_at >= win.lo AND r.granted_at < win.hi GROUP BY 1
),
posted AS (
  SELECT {_WK.format(col="j.created_at")} AS wk, count(*) AS jobs_posted
  FROM jobs.jobs j, win WHERE j.created_at >= win.lo AND j.created_at < win.hi GROUP BY 1
),
applied AS (
  SELECT {_WK.format(col="a.created_at")} AS wk, count(*) AS applications,
         percentile_cont(0.5) WITHIN GROUP (
           ORDER BY extract(epoch FROM a.decided_at - a.created_at) / 60)
           FILTER (WHERE a.decided_at IS NOT NULL AND a.status <> 'withdrawn')
           AS median_response_minutes
  FROM jobs.applications a, win
  WHERE a.created_at >= win.lo AND a.created_at < win.hi GROUP BY 1
),
decided AS (
  SELECT {_WK.format(col="a.decided_at")} AS wk, count(*) AS hires
  FROM jobs.applications a, win
  WHERE a.decided_at >= win.lo AND a.decided_at < win.hi
    AND a.status IN ('accepted', 'unlocked', 'completed', 'no_show') GROUP BY 1
),
unlocked AS (
  SELECT {_WK.format(col="a.unlocked_at")} AS wk, count(*) AS unlocks,
         count(*) FILTER (WHERE a.status = 'completed') AS unlocks_completed
  FROM jobs.applications a, win
  WHERE a.unlocked_at >= win.lo AND a.unlocked_at < win.hi GROUP BY 1
),
ended AS (
  SELECT {_WK.format(col="j.ends_at")} AS wk,
         count(*) FILTER (WHERE a.status IN ('completed', 'no_show')) AS finished
  FROM jobs.jobs j JOIN jobs.applications a ON a.job_id = j.id, win
  WHERE j.ends_at >= win.lo AND j.ends_at < win.hi GROUP BY 1
),
strikes AS (
  SELECT {_WK.format(col="j.ends_at")} AS wk, count(*) AS no_shows
  FROM safety.strikes s JOIN jobs.jobs j ON j.id = s.job_id, win
  WHERE s.kind = 'no_show' AND s.voided_at IS NULL
    AND j.ends_at >= win.lo AND j.ends_at < win.hi GROUP BY 1
),
paid AS (
  SELECT {_WK.format(col="o.paid_at")} AS wk,
         COALESCE(sum(o.amount_paise) FILTER (WHERE o.kind = 'unlock'), 0) AS unlock_paid_paise,
         COALESCE(sum(o.amount_paise) FILTER (WHERE o.kind = 'boost'), 0) AS boost_paid_paise,
         COALESCE(sum(o.amount_paise) FILTER (WHERE o.kind = 'subscription'), 0)
           AS plan_paid_paise
  FROM payments.orders o, win
  WHERE o.paid_at >= win.lo AND o.paid_at < win.hi
    AND o.gateway NOT IN ('credit', 'plan')  -- free unlocks (referral credit, plan) bring no money
  GROUP BY 1
)
SELECT
  w.week_start,
  w.stop > now() AS partial,
  COALESCE(roles.new_freelancers, 0) AS new_freelancers,
  COALESCE(roles.new_clients, 0) AS new_clients,
  COALESCE(posted.jobs_posted, 0) AS jobs_posted,
  COALESCE(applied.applications, 0) AS applications,
  COALESCE(decided.hires, 0) AS hires,
  COALESCE(unlocked.unlocks, 0) AS unlocks,
  COALESCE(unlocked.unlocks_completed, 0) AS unlocks_completed,
  applied.median_response_minutes,
  COALESCE(ended.finished, 0) AS finished,
  COALESCE(strikes.no_shows, 0) AS no_shows,
  COALESCE(paid.unlock_paid_paise, 0) AS unlock_paid_paise,
  COALESCE(paid.boost_paid_paise, 0) AS boost_paid_paise,
  COALESCE(paid.plan_paid_paise, 0) AS plan_paid_paise
FROM weeks w
LEFT JOIN roles ON roles.wk = w.week_start
LEFT JOIN posted ON posted.wk = w.week_start
LEFT JOIN applied ON applied.wk = w.week_start
LEFT JOIN decided ON decided.wk = w.week_start
LEFT JOIN unlocked ON unlocked.wk = w.week_start
LEFT JOIN ended ON ended.wk = w.week_start
LEFT JOIN strikes ON strikes.wk = w.week_start
LEFT JOIN paid ON paid.wk = w.week_start
ORDER BY w.week_start DESC
"""
)

# What counts as "active" in a later week, per role: (user, time) rows. Fixed SQL, never input.
_ACTIVITY = {
    "freelancer": "SELECT x.freelancer_id AS user_id, x.created_at AS at FROM jobs.applications x",
    "client": "SELECT x.client_id AS user_id, x.created_at AS at FROM jobs.jobs x",
}


def _cohort_sql(role: str) -> str:
    """Members once, their activity once, then "which week after signup" by arithmetic."""
    activity = _ACTIVITY[role]
    return (
        "WITH"
        + _WEEKS
        + f""",
members AS (
  -- The week worked out per person, not each person compared with every week.
  SELECT w.week_start, w.start, r.user_id FROM weeks w
  JOIN identity.user_roles r ON r.role = '{role}'
   AND {_WK.format(col="r.granted_at")} = w.week_start
),
acts AS (
  SELECT DISTINCT m.week_start, m.user_id,
         floor(extract(epoch FROM a.at - m.start) / 604800)::int AS k
  FROM members m JOIN ({activity}) a ON a.user_id = m.user_id
  WHERE a.at >= m.start + interval '7 days'
    AND a.at < m.start + {COHORT_WEEKS + 1} * interval '7 days'
),
sizes AS (SELECT week_start, count(*) AS size FROM members GROUP BY 1),
active AS (
  SELECT week_start, k, count(DISTINCT user_id) AS active FROM acts GROUP BY 1, 2
)
SELECT w.week_start, k.k,
  COALESCE(sizes.size, 0) AS size,
  w.start + (k.k + 1) * interval '7 days' <= now() AS complete,
  COALESCE(active.active, 0) AS active
FROM weeks w CROSS JOIN generate_series(1, {COHORT_WEEKS}) AS k(k)
LEFT JOIN sizes ON sizes.week_start = w.week_start
LEFT JOIN active ON active.week_start = w.week_start AND active.k = k.k
ORDER BY w.week_start DESC, k.k
"""
    )


# Postgres can't size the generated week list, so it over-estimates these joins (about 1.4
# million rows planned for 13 thousand real ones). That fake cost crosses the JIT threshold
# and Postgres then spends ~4.5 s compiling code for ~0.2 s of work, past the 3 s statement
# timeout (found in the 10 Dec 2026 audit). JIT only pays off for long analytic scans, so it
# is switched off for these reads only: SET LOCAL ends with this transaction.
_NO_JIT = "SET LOCAL jit = off"


def _pct(part: int, whole: int) -> float | None:
    return None if whole == 0 else round(100.0 * part / whole, 1)


@dataclass(frozen=True)
class WeekMetrics:
    week_start: dt.date
    partial: bool  # the current week: numbers still growing
    new_freelancers: int
    new_clients: int
    jobs_posted: int
    applications: int
    hires: int
    unlocks: int
    unlock_to_hire_pct: float | None
    median_response_minutes: float | None
    finished: int
    no_shows: int
    no_show_rate_pct: float | None
    unlock_paid_paise: int
    boost_paid_paise: int
    plan_paid_paise: int = 0  # worker plan months (12 Dec 2026), GST included


@dataclass(frozen=True)
class Cohort:
    week_start: dt.date
    size: int
    # % active in weeks 1..4 after signing up; None = that week hasn't ended (or empty cohort)
    retention_pct: list[float | None]


def read_weekly(session_factory: sessionmaker[Session], weeks: int) -> list[WeekMetrics]:
    with session_factory() as s:
        s.execute(text(_NO_JIT))
        rows = s.execute(text(_WEEKLY_SQL), {"weeks": weeks}).mappings().all()
    out: list[WeekMetrics] = []
    for r in rows:
        median = r["median_response_minutes"]
        out.append(
            WeekMetrics(
                week_start=r["week_start"],
                partial=bool(r["partial"]),
                new_freelancers=int(r["new_freelancers"]),
                new_clients=int(r["new_clients"]),
                jobs_posted=int(r["jobs_posted"]),
                applications=int(r["applications"]),
                hires=int(r["hires"]),
                unlocks=int(r["unlocks"]),
                unlock_to_hire_pct=_pct(int(r["unlocks_completed"]), int(r["unlocks"])),
                median_response_minutes=None if median is None else round(float(median), 1),
                finished=int(r["finished"]),
                no_shows=int(r["no_shows"]),
                no_show_rate_pct=_pct(int(r["no_shows"]), int(r["finished"])),
                unlock_paid_paise=int(r["unlock_paid_paise"]),
                boost_paid_paise=int(r["boost_paid_paise"]),
                plan_paid_paise=int(r["plan_paid_paise"]),
            )
        )
    return out


def read_cohorts(session_factory: sessionmaker[Session], role: str, weeks: int) -> list[Cohort]:
    if role not in _ACTIVITY:
        raise ValueError(f"unknown cohort role {role!r}")
    with session_factory() as s:
        s.execute(text(_NO_JIT))
        rows = s.execute(text(_cohort_sql(role)), {"weeks": weeks}).mappings().all()
    by_week: dict[dt.date, dict[str, Any]] = {}
    for r in rows:
        c = by_week.setdefault(r["week_start"], {"size": int(r["size"]), "ret": []})
        done = bool(r["complete"])
        c["ret"].append(_pct(int(r["active"]), c["size"]) if done else None)
    return [
        Cohort(week_start=w, size=c["size"], retention_pct=c["ret"])
        for w, c in sorted(by_week.items(), reverse=True)
    ]
