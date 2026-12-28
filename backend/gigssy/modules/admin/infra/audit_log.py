"""Reads ``ops.audit_log`` for the console's Audit log page (redesign 6.3).

Like ``kpis.py`` this is a read-only report across module schemas: it adds names to ids (who
did it, whom it was about) and no module's rules depend on it. The log itself can't be
changed: a trigger refuses UPDATE and DELETE.

Paging goes by ``id``, which grows with time, so "older than this id" never skips or repeats
a row while new ones arrive, and the primary key already serves that order.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.audit import AuditEntry, SqlAuditLog

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass(frozen=True)
class AuditFilter:
    actor_kind: str | None = None  # 'staff' | 'system' | 'user'
    group: str | None = None  # 'kyc' = every kyc.* action
    actor_id: uuid.UUID | None = None
    about_id: uuid.UUID | None = None
    first_day: date | None = None  # calendar days in India, both included
    last_day: date | None = None


@dataclass(frozen=True)
class AuditRow:
    id: int
    at: datetime
    actor_kind: str
    actor_id: uuid.UUID | None
    actor_name: str | None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    about_id: uuid.UUID | None  # the person it was about, when there is one
    about_name: str | None
    label: str | None  # 'GIG-1002' or the gig's title
    data: dict[str, Any]
    ip: str | None  # staff only: where a staff account was used from


# The rows are chosen first (newest N ids), and only those get their names looked up.
_SQL = """
WITH picked AS (
  SELECT * FROM ops.audit_log a
  WHERE {where}
  ORDER BY a.id DESC LIMIT :limit
), named AS (
  SELECT a.*, d.case_no, j.title,
         CASE a.entity_type
           WHEN 'user' THEN a.entity_id
           WHEN 'kyc_submission' THEN k.user_id
           WHEN 'police_check' THEN p.user_id
           WHEN 'report' THEN r.reported_user_id
           WHEN 'dispute' THEN d.opened_by
           WHEN 'refund' THEN o.user_id
           WHEN 'job' THEN j.client_id
           WHEN 'rating' THEN t.rater_id
         END AS about_id
  FROM picked a
  LEFT JOIN trust.kyc_submissions k ON a.entity_type = 'kyc_submission' AND k.id = a.entity_id
  LEFT JOIN trust.police_checks p ON a.entity_type = 'police_check' AND p.id = a.entity_id
  LEFT JOIN safety.reports r ON a.entity_type = 'report' AND r.id = a.entity_id
  LEFT JOIN safety.disputes d ON a.entity_type = 'dispute' AND d.id = a.entity_id
  LEFT JOIN payments.refunds f ON a.entity_type = 'refund' AND f.id = a.entity_id
  LEFT JOIN payments.payments y ON y.id = f.payment_id
  LEFT JOIN payments.orders o ON o.id = y.order_id
  LEFT JOIN reviews.ratings t ON a.entity_type = 'rating' AND t.id = a.entity_id
  LEFT JOIN jobs.jobs j ON j.id =
    CASE a.entity_type WHEN 'job' THEN a.entity_id WHEN 'rating' THEN t.job_id END
)
SELECT n.id, n.created_at, n.actor_kind, n.actor_id, actor.display_name AS actor_name, n.action,
       n.entity_type, n.entity_id, n.about_id, about.display_name AS about_name,
       COALESCE('GIG-' || n.case_no, n.title) AS label, n.data,
       CASE WHEN n.actor_kind = 'staff' THEN host(n.ip) END AS ip
FROM named n
LEFT JOIN identity.users actor ON actor.id = n.actor_id
LEFT JOIN identity.users about ON about.id = n.about_id
ORDER BY n.id DESC
"""

# Everything filed under this person: their account, and their checks, reports, cases, refunds
# and gigs. (entity_type, entity_id) is what the ``audit_entity`` index is on.
_ABOUT = """(a.entity_type, a.entity_id) IN (
    SELECT 'user', CAST(:about AS uuid)
    UNION ALL SELECT 'kyc_submission', id FROM trust.kyc_submissions WHERE user_id = :about
    UNION ALL SELECT 'police_check', id FROM trust.police_checks WHERE user_id = :about
    UNION ALL SELECT 'report', id FROM safety.reports WHERE reported_user_id = :about
    UNION ALL SELECT 'dispute', id FROM safety.disputes WHERE opened_by = :about
    UNION ALL SELECT 'job', id FROM jobs.jobs WHERE client_id = :about
    UNION ALL SELECT 'rating', id FROM reviews.ratings WHERE rater_id = :about
    UNION ALL SELECT 'refund', f.id FROM payments.refunds f
      JOIN payments.payments y ON y.id = f.payment_id
      JOIN payments.orders o ON o.id = y.order_id WHERE o.user_id = :about)"""


def _where(f: AuditFilter, before: int | None) -> tuple[str, dict[str, Any]]:
    parts: list[str] = ["true"]
    params: dict[str, Any] = {}

    def add(sql: str, **values: Any) -> None:
        parts.append(sql)
        params.update(values)

    if before is not None:
        add("a.id < :before", before=before)
    if f.actor_kind:
        add("a.actor_kind = :kind", kind=f.actor_kind)
    if f.group:
        add("starts_with(a.action, :prefix)", prefix=f.group + ".")
    if f.actor_id:
        add("a.actor_id = :actor", actor=f.actor_id)
    if f.about_id:
        add(_ABOUT, about=f.about_id)
    if f.first_day:
        add(
            "a.created_at >= CAST(:first AS date)::timestamp AT TIME ZONE 'Asia/Kolkata'",
            first=f.first_day,
        )
    if f.last_day:
        add(
            "a.created_at < (CAST(:last AS date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'",
            last=f.last_day,
        )
    return " AND ".join(parts), params


def _read(s: Session, f: AuditFilter, limit: int, before: int | None) -> list[AuditRow]:
    where, params = _where(f, before)
    rows = s.execute(text(_SQL.format(where=where)), {**params, "limit": limit}).mappings()
    return [AuditRow(at=r["created_at"], **{k: r[k] for k in r if k != "created_at"}) for r in rows]


def read_audit(
    session_factory: sessionmaker[Session],
    f: AuditFilter,
    limit: int,
    before: int | None = None,
) -> tuple[list[AuditRow], int | None]:
    """One page, newest first, and the id to ask for the next one (None = that was all)."""
    with session_factory() as s:
        rows = _read(s, f, limit + 1, before)
    page = rows[:limit]
    return page, page[-1].id if len(rows) > limit else None


def export_audit(
    session_factory: sessionmaker[Session],
    f: AuditFilter,
    limit: int,
    staff_id: uuid.UUID,
    ip: str | None,
) -> tuple[list[AuditRow], bool]:
    """The rows for a file, and whether there were more. Taking a copy of the log out of the
    console is itself written to the log, in the same transaction."""
    with session_factory.begin() as s:
        rows = _read(s, f, limit + 1, None)
        page = rows[:limit]
        used = {k: str(v) for k, v in asdict(f).items() if v is not None}
        SqlAuditLog(s).append(
            AuditEntry(
                staff_id,
                "staff",
                "audit.export",
                "audit_log",
                None,
                {"rows": len(page), "filters": used},
                ip,
            )
        )
    return page, len(rows) > limit
