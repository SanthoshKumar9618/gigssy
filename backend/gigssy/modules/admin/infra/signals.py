"""Fraud signals (redesign 6.10): patterns a person should look at.

Worked out from other modules' tables on every read; nothing is stored and nobody is blocked by
one. Staff can dismiss a signal (Safety keeps that): it stays away until something new happens.

Not here: "several accounts on one phone". ``identity.devices`` keeps only the newest account of
a phone, and collecting device ids would have to be in the privacy policy first.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Literal

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

FEE_BYPASS_REPORTERS = 2
NO_SHOWS = 2
CANCELLED_AFTER_UNLOCK = 3


@dataclass(frozen=True)
class Signal:
    kind: Literal["fee_bypass", "unlock_no_show", "cancels_after_unlock"]
    severity: Literal["high", "medium", "low"]
    user_id: uuid.UUID
    display_name: str
    account_status: str
    count: int  # reporters | no-shows | cancelled gigs, in 30 days
    out_of: int | None  # contacts unlocked | gigs posted, in 30 days
    last_at: datetime


@dataclass(frozen=True)
class SignalNumbers:
    open_signals: int  # all of them, not only this page
    fee_bypass_reports_7d: int
    hidden_by_rule: int


_SQL = """
WITH found AS (
  SELECT 'fee_bypass' AS kind, 1 AS rank, 'high' AS severity, r.reported_user_id AS user_id,
         count(DISTINCT r.reporter_id) AS count, CAST(NULL AS bigint) AS out_of,
         max(r.created_at) AS last_at
  FROM safety.reports r
  WHERE r.reason = 'fee_bypass' AND r.status <> 'dismissed'
    AND r.created_at > now() - interval '30 days'
  GROUP BY r.reported_user_id HAVING count(DISTINCT r.reporter_id) >= :reporters
  UNION ALL
  SELECT 'unlock_no_show', 2, 'medium', k.user_id, count(*),
         (SELECT count(*) FROM jobs.applications a WHERE a.freelancer_id = k.user_id
            AND a.unlocked_at > now() - interval '30 days'), max(k.created_at)
  FROM safety.strikes k JOIN jobs.applications w ON w.id = k.application_id
  WHERE k.kind = 'no_show' AND k.voided_at IS NULL AND w.unlocked_at IS NOT NULL
    AND k.created_at > now() - interval '30 days'
  GROUP BY k.user_id HAVING count(*) >= :no_shows
  UNION ALL
  SELECT 'cancels_after_unlock', 3, 'low', j.client_id, count(*),
         (SELECT count(*) FROM jobs.jobs p WHERE p.client_id = j.client_id
            AND (p.created_at > now() - interval '30 days'
                 OR p.cancelled_at > now() - interval '30 days')), max(j.cancelled_at)
  FROM jobs.jobs j
  WHERE j.status = 'cancelled' AND j.cancelled_at > now() - interval '30 days'
    AND EXISTS (SELECT 1 FROM jobs.applications a
                 WHERE a.job_id = j.id AND a.unlocked_at IS NOT NULL)
  GROUP BY j.client_id HAVING count(*) >= :cancelled
)
SELECT f.kind, f.severity, f.user_id, u.display_name, u.status AS account_status, f.count,
       f.out_of, f.last_at
FROM found f
JOIN identity.users u ON u.id = f.user_id AND u.status <> 'deleted'
LEFT JOIN safety.signal_dismissals d ON d.kind = f.kind AND d.user_id = f.user_id
WHERE d.dismissed_at IS NULL OR f.last_at > d.dismissed_at
ORDER BY f.rank, f.last_at DESC, f.user_id
"""

_NUMBERS = """
SELECT
  (SELECT count(*) FROM safety.reports WHERE reason = 'fee_bypass'
    AND created_at > now() - interval '7 days') AS fee_bypass_reports_7d,
  (SELECT count(DISTINCT user_id) FROM safety.suspensions
    WHERE source = 'auto' AND lifted_at IS NULL) AS hidden_by_rule
"""


def read_signals(
    session_factory: sessionmaker[Session], limit: int, offset: int = 0
) -> tuple[SignalNumbers, list[Signal]]:
    """One page. Every signal is worked out to rank them, so the total comes for free."""
    with session_factory() as s:
        numbers = s.execute(text(_NUMBERS)).mappings().one()
        found = s.execute(
            text(_SQL),
            {
                "reporters": FEE_BYPASS_REPORTERS,
                "no_shows": NO_SHOWS,
                "cancelled": CANCELLED_AFTER_UNLOCK,
            },
        ).mappings()
        rows = found.all()
    page = rows[offset : offset + limit]
    return SignalNumbers(open_signals=len(rows), **numbers), [Signal(**r) for r in page]
