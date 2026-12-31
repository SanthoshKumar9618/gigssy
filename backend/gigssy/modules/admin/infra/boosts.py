"""Boosts page (redesign 6.10): paid boosts and what happened after them.

A read-only report across module schemas, like ``kpis.py``. It starts from the orders, not from
``payments.boosts``: a boost refunded because the gig closed while the client paid never ran, so
it has no row there. "Alerted" and "applied" count from the start of the boost to its end.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Literal

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass(frozen=True)
class BoostRow:
    order_id: uuid.UUID
    job_id: uuid.UUID
    job_title: str
    category: str
    client_id: uuid.UUID
    client_name: str
    tier: Literal["urgent", "wide"]
    state: Literal["running", "ended", "refunded"]
    paid_at: datetime
    starts_at: datetime | None  # None = refunded before it could start
    ends_at: datetime | None
    amount_paise: int
    refunded_paise: int
    alerted: int
    applied: int
    hired: bool


@dataclass(frozen=True)
class BoostSummary:
    running: int
    ended: int
    refunded: int
    month_count: int
    month_paid_paise: int
    month_refunded_paise: int
    month_started: int
    month_hired: int


# A boost of a gig that is no longer running helps nobody: it counts as ended.
_BOOSTS = """
WITH back AS (
  SELECT y.order_id, sum(f.amount_paise) AS paise
  FROM payments.refunds f JOIN payments.payments y ON y.id = f.payment_id
  WHERE f.status = 'processed' GROUP BY 1
), boosts AS (
  SELECT o.id AS order_id, o.job_id, o.boost_tier AS tier, o.paid_at, o.amount_paise,
         b.starts_at, b.ends_at, COALESCE(back.paise, 0)::int AS refunded_paise,
         CASE WHEN o.status = 'refunded' OR b.id IS NULL THEN 'refunded'
              WHEN b.ends_at > now() AND j.status IN ('open', 'filled', 'in_progress')
                THEN 'running'
              ELSE 'ended' END AS state,
         j.title AS job_title, j.category_code AS category, j.client_id,
         b.starts_at IS NOT NULL AND EXISTS (
           SELECT 1 FROM jobs.applications a WHERE a.job_id = o.job_id
             AND a.decided_at >= b.starts_at
             AND a.status IN ('accepted', 'unlocked', 'completed', 'no_show')) AS hired
  FROM payments.orders o
  JOIN jobs.jobs j ON j.id = o.job_id
  LEFT JOIN payments.boosts b ON b.order_id = o.id
  LEFT JOIN back ON back.order_id = o.id
  WHERE o.kind = 'boost' AND o.paid_at IS NOT NULL
)"""

_LIST = (
    _BOOSTS
    + """, picked AS (
  SELECT * FROM boosts WHERE state = :state
  ORDER BY COALESCE(starts_at, paid_at) DESC, order_id LIMIT :limit OFFSET :offset
)
SELECT p.*, u.display_name AS client_name,
  (SELECT count(DISTINCT i.user_id) FROM notify.inbox i
    WHERE i.type = 'job_nearby' AND i.data->>'job_id' = p.job_id::text
      AND i.created_at >= p.starts_at AND i.created_at <= p.ends_at) AS alerted,
  (SELECT count(*) FROM jobs.applications a
    WHERE a.job_id = p.job_id AND a.created_at >= p.starts_at AND a.created_at <= p.ends_at)
    AS applied
FROM picked p JOIN identity.users u ON u.id = p.client_id
ORDER BY COALESCE(p.starts_at, p.paid_at) DESC, p.order_id
"""
)

_SUMMARY = (
    _BOOSTS
    + """, month AS (
  SELECT * FROM boosts WHERE paid_at >=
    date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
)
SELECT
  (SELECT count(*) FROM boosts WHERE state = 'running') AS running,
  (SELECT count(*) FROM boosts WHERE state = 'ended') AS ended,
  (SELECT count(*) FROM boosts WHERE state = 'refunded') AS refunded,
  (SELECT count(*) FROM month) AS month_count,
  (SELECT COALESCE(sum(amount_paise), 0)::int FROM month) AS month_paid_paise,
  (SELECT COALESCE(sum(refunded_paise), 0)::int FROM month) AS month_refunded_paise,
  (SELECT count(*) FROM month WHERE starts_at IS NOT NULL) AS month_started,
  (SELECT count(*) FROM month WHERE hired) AS month_hired
"""
)


def read_boosts(
    session_factory: sessionmaker[Session], state: str, limit: int, offset: int = 0
) -> tuple[BoostSummary, list[BoostRow]]:
    with session_factory() as s:
        summary = s.execute(text(_SUMMARY)).mappings().one()
        page = {"state": state, "limit": limit, "offset": offset}
        rows = s.execute(text(_LIST), page).mappings().all()
    return BoostSummary(**summary), [BoostRow(**r) for r in rows]
