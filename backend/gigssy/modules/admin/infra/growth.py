"""Growth page (redesign 6.10): people, gigs and who comes back, per month in India.

Read-only, counts only, like ``metrics.py`` (which does the same per week). "Came back in month
k" = applied to a gig or posted one in the k-th month after joining; None while that month isn't
over, because a half month would look like people leaving.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass(frozen=True)
class MonthGrowth:
    month: date  # its first day
    partial: bool
    new_people: int
    jobs_posted: int
    back_pct: list[float | None]  # months 1, 2, ... after joining


@dataclass(frozen=True)
class Growth:
    people: int
    applied_30d: int
    posted_30d: int
    started_30d: int
    filled_30d: int
    months: list[MonthGrowth]  # newest first
    demand: list[tuple[str, int]]  # category, gigs posted in 30 days; most first


_MONTHS = """
WITH months AS (
  SELECT ms::date AS month, ms AT TIME ZONE 'Asia/Kolkata' AS start,
         (ms + interval '1 month') AT TIME ZONE 'Asia/Kolkata' AS stop
  FROM generate_series(
    date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - (:months - 1) * interval '1 month',
    date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata'), interval '1 month') AS ms
), win AS (SELECT min(start) AS lo FROM months),
joined AS (
  SELECT u.id, date_trunc('month', u.created_at AT TIME ZONE 'Asia/Kolkata')::date AS month
  FROM identity.users u, win WHERE u.created_at >= win.lo
), posted AS (
  SELECT j.client_id AS user_id,
         date_trunc('month', j.created_at AT TIME ZONE 'Asia/Kolkata')::date AS month
  FROM jobs.jobs j, win WHERE j.created_at >= win.lo
), active AS (
  SELECT user_id, month FROM posted
  UNION
  SELECT a.freelancer_id, date_trunc('month', a.created_at AT TIME ZONE 'Asia/Kolkata')::date
  FROM jobs.applications a, win WHERE a.created_at >= win.lo
), back AS MATERIALIZED (  -- once, not once per month shown
  SELECT j.month AS joined, a.month AS active, count(*) AS n
  FROM joined j JOIN active a ON a.user_id = j.id AND a.month > j.month GROUP BY 1, 2
), joined_n AS MATERIALIZED (SELECT month, count(*) AS n FROM joined GROUP BY 1),
posted_n AS MATERIALIZED (SELECT month, count(*) AS n FROM posted GROUP BY 1)
SELECT m.month, m.stop > now() AS partial,
  COALESCE((SELECT n FROM joined_n WHERE joined_n.month = m.month), 0) AS new_people,
  COALESCE((SELECT n FROM posted_n WHERE posted_n.month = m.month), 0) AS jobs_posted,
  (SELECT COALESCE(json_object_agg(b.active, b.n), '{}') FROM back b WHERE b.joined = m.month)
    AS back
FROM months m ORDER BY m.month DESC
"""

# Filled: of the gigs that should have started in the last 30 days, those that hired someone.
_NOW = """
SELECT
  (SELECT count(*) FROM identity.users WHERE status = 'active') AS people,
  (SELECT count(DISTINCT freelancer_id) FROM jobs.applications
    WHERE created_at > now() - interval '30 days') AS applied_30d,
  (SELECT count(DISTINCT client_id) FROM jobs.jobs
    WHERE created_at > now() - interval '30 days') AS posted_30d,
  count(*) AS started_30d,
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM jobs.applications a WHERE a.job_id = j.id
      AND a.status IN ('accepted', 'unlocked', 'completed', 'no_show'))) AS filled_30d
FROM jobs.jobs j WHERE j.starts_at > now() - interval '30 days' AND j.starts_at <= now()
"""

_DEMAND = """
SELECT c.name, count(*) AS n
FROM jobs.jobs j JOIN kernel.categories c ON c.code = j.category_code
WHERE j.created_at > now() - interval '30 days'
GROUP BY c.name ORDER BY n DESC, c.name
"""


def read_growth(session_factory: sessionmaker[Session], months: int) -> Growth:
    with session_factory() as s:
        now = s.execute(text(_NOW)).mappings().one()
        rows = s.execute(text(_MONTHS), {"months": months}).mappings().all()
        demand = [(r.name, r.n) for r in s.execute(text(_DEMAND))]
    over = [r["month"] for r in reversed(rows) if not r["partial"]]
    everyone = [r["month"] for r in reversed(rows)]
    out = []
    for r in rows:
        later = everyone[everyone.index(r["month"]) + 1 :]
        size = r["new_people"]
        out.append(
            MonthGrowth(
                month=r["month"],
                partial=r["partial"],
                new_people=size,
                jobs_posted=r["jobs_posted"],
                back_pct=[
                    round(100 * r["back"].get(m.isoformat(), 0) / size, 1)
                    if size and m in over
                    else None
                    for m in later
                ],
            )
        )
    return Growth(**now, months=out, demand=demand)
