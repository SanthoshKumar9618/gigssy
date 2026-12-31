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
  (SELECT COALESCE(sum(amount_paise), 0) FROM payments.orders, today
    WHERE kind = 'subscription' AND status = 'paid' AND paid_at >= today.start)
      AS plan_paid_today_paise,
  (SELECT CASE WHEN count(*) = 0 THEN 0
               ELSE round(100.0 * count(*) FILTER (WHERE status = 'completed') / count(*), 1)
          END FROM unlocked_30d) AS unlock_to_hire_pct,
  (SELECT count(*) FROM trust.kyc_submissions WHERE status = 'in_review') AS kyc_queue_depth,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(submitted_at)) / 60), 0)
     FROM trust.kyc_submissions WHERE status = 'in_review') AS oldest_kyc_minutes,
  (SELECT count(*) FROM ops.dead_letters WHERE replayed_at IS NULL) AS dead_letters_count,
  (SELECT count(*) FROM safety.reports WHERE status = 'open') AS open_reports,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(created_at)) / 60), 0)
     FROM safety.reports WHERE status = 'open') AS oldest_report_minutes,
  (SELECT count(*) FROM safety.disputes WHERE status = 'open') AS open_disputes,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(waiting_since)) / 60), 0)
     FROM safety.disputes WHERE status = 'open') AS oldest_dispute_minutes,
  (SELECT count(*) FROM trust.police_checks WHERE status IN ('requested','in_review'))
      AS police_checks_waiting,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(requested_at)) / 60), 0)
     FROM trust.police_checks WHERE status IN ('requested','in_review'))
      AS oldest_police_minutes,
  (SELECT count(*) FROM safety.strikes
    WHERE kind = 'no_show' AND voided_at IS NULL
      AND created_at >= now() - interval '7 days') AS no_shows_7d,
  (SELECT count(DISTINCT user_id) FROM safety.apply_bans
    WHERE lifted_at IS NULL AND until > now()) AS apply_bans_active,
  (SELECT count(*) FROM identity.deletion_requests
    WHERE status IN ('requested','in_progress')) AS deletions_pending,
  (SELECT count(*) FROM identity.deletion_requests
    WHERE status = 'in_progress' AND started_at < now() - interval '1 hour')
      AS deletions_stuck,
  (SELECT count(*) FROM identity.contact_changes WHERE status = 'requested')
      AS contact_changes_waiting,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(requested_at)) / 60), 0)
     FROM identity.contact_changes WHERE status = 'requested') AS oldest_contact_change_minutes,
  (SELECT count(*) FROM notify.announcements WHERE status = 'requested')
      AS announcements_waiting,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(requested_at)) / 60), 0)
     FROM notify.announcements WHERE status = 'requested') AS oldest_announcement_minutes,
  (SELECT count(*) FROM payments.refunds WHERE status IN ('requested','approved'))
      AS refunds_waiting,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(created_at)) / 60), 0)
     FROM payments.refunds WHERE status IN ('requested','approved')) AS oldest_refund_minutes,
  (SELECT count(*) FROM payments.refunds WHERE status = 'failed') AS refunds_failed,
  (SELECT count(*) FROM payments.orders o
    WHERE o.kind = 'unlock' AND o.status = 'paid' AND o.paid_at < now() - interval '10 minutes'
      AND NOT EXISTS (SELECT 1 FROM payments.unlocks u WHERE u.order_id = o.id))
      AS stuck_unlocks,
  (SELECT floor(extract(epoch FROM now() - max(beat_at)))
     FROM ops.worker_heartbeats WHERE stopped_at IS NULL) AS worker_last_seen_seconds,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(occurred_at))), 0)
     FROM ops.outbox WHERE published_at IS NULL) AS outbox_oldest_seconds
"""


def read_kpis(session_factory: sessionmaker[Session]) -> OpsKpiSnapshot:
    with session_factory() as s:
        row = s.execute(text(_KPI_SQL)).mappings().one()
    return OpsKpiSnapshot(
        open_jobs=int(row["open_jobs"]),
        applications_today=int(row["applications_today"]),
        unlocks_today=int(row["unlocks_today"]),
        plan_paid_today_paise=int(row["plan_paid_today_paise"]),
        unlock_to_hire_pct=float(row["unlock_to_hire_pct"]),
        kyc_queue_depth=int(row["kyc_queue_depth"]),
        oldest_kyc_minutes=int(row["oldest_kyc_minutes"]),
        dead_letters_count=int(row["dead_letters_count"]),
        open_reports=int(row["open_reports"]),
        oldest_report_minutes=int(row["oldest_report_minutes"]),
        open_disputes=int(row["open_disputes"]),
        oldest_dispute_minutes=int(row["oldest_dispute_minutes"]),
        police_checks_waiting=int(row["police_checks_waiting"]),
        oldest_police_minutes=int(row["oldest_police_minutes"]),
        no_shows_7d=int(row["no_shows_7d"]),
        apply_bans_active=int(row["apply_bans_active"]),
        deletions_pending=int(row["deletions_pending"]),
        deletions_stuck=int(row["deletions_stuck"]),
        contact_changes_waiting=int(row["contact_changes_waiting"]),
        oldest_contact_change_minutes=int(row["oldest_contact_change_minutes"]),
        announcements_waiting=int(row["announcements_waiting"]),
        oldest_announcement_minutes=int(row["oldest_announcement_minutes"]),
        refunds_waiting=int(row["refunds_waiting"]),
        oldest_refund_minutes=int(row["oldest_refund_minutes"]),
        refunds_failed=int(row["refunds_failed"]),
        stuck_unlocks=int(row["stuck_unlocks"]),
        worker_last_seen_seconds=None
        if row["worker_last_seen_seconds"] is None
        else int(row["worker_last_seen_seconds"]),
        outbox_oldest_seconds=int(row["outbox_oldest_seconds"]),
    )
