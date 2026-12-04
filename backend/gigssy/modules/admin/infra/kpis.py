"""Pilot KPIs for the admin dashboard, read straight from Postgres (doc 10 "KPI page").

One read-only query across module schemas. That is allowed for ops reporting (like the
dead-letter list): it never writes, and no module's rules depend on it. "Today" means the
Indian calendar day (IST), not UTC, so the numbers match what staff see on their clocks.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.admin.domain.models import OpsKpiSnapshot

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

_KPI_SQL = """
WITH today AS (
  SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata'
         AS start
), unlocked_30d AS (
  SELECT status FROM jobs.applications WHERE unlocked_at >= now() - interval '30 days'
)
SELECT
  (SELECT count(*) FROM jobs.jobs WHERE status = 'open') AS open_jobs,
  (SELECT count(*) FROM jobs.applications, today WHERE created_at >= today.start)
      AS applications_today,
  (SELECT count(*) FROM jobs.applications, today WHERE unlocked_at >= today.start)
      AS unlocks_today,
  (SELECT CASE WHEN count(*) = 0 THEN 0
               ELSE round(100.0 * count(*) FILTER (WHERE status = 'completed') / count(*), 1)
          END FROM unlocked_30d) AS unlock_to_hire_pct,
  (SELECT count(*) FROM trust.kyc_submissions WHERE status = 'in_review') AS kyc_queue_depth,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(submitted_at)) / 60), 0)
     FROM trust.kyc_submissions WHERE status = 'in_review') AS oldest_kyc_minutes,
  (SELECT count(*) FROM ops.dead_letters WHERE replayed_at IS NULL) AS dead_letters_count
"""


def read_kpis(session_factory: sessionmaker[Session]) -> OpsKpiSnapshot:
    with session_factory() as s:
        row = s.execute(text(_KPI_SQL)).mappings().one()
    return OpsKpiSnapshot(
        open_jobs=int(row["open_jobs"]),
        applications_today=int(row["applications_today"]),
        unlocks_today=int(row["unlocks_today"]),
        unlock_to_hire_pct=float(row["unlock_to_hire_pct"]),
        kyc_queue_depth=int(row["kyc_queue_depth"]),
        oldest_kyc_minutes=int(row["oldest_kyc_minutes"]),
        dead_letters_count=int(row["dead_letters_count"]),
    )
