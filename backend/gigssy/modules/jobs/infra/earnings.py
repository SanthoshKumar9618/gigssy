"""What a worker earned, month by month (redesign 6.6).

The client pays the worker directly, so the amounts are the pay agreed on the gig, and "received"
is only what the worker ticked.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.jobs.infra.postgres import WHOLE_PAY
from gigssy.shared.kernel import Conflict, NotFound
from gigssy.shared.months import Month, month_of

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


class GigNotFinished(Conflict):
    code = "GIG_NOT_FINISHED"


@dataclass(frozen=True)
class EarnedGig:
    application_id: uuid.UUID
    job_id: uuid.UUID
    title: str
    category: str
    client_name: str | None  # None once the client is hidden, suspended or gone
    pay_paise: int
    completed_at: datetime
    received_at: datetime | None


@dataclass(frozen=True)
class Earnings:
    month: str
    first_month: str | None
    items: list[EarnedGig]
    earned_paise: int
    received_paise: int
    to_collect_paise: int
    to_collect_before_paise: int


_MINE = """FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id
    WHERE a.freelancer_id = :u AND a.status = 'completed' AND j.completed_at IS NOT NULL"""


class SqlEarnings:
    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._sf = session_factory

    def of(self, user_id: uuid.UUID, month: Month) -> Earnings:
        params = {"u": user_id, "start": month.start, "end": month.end}
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"""
                    SELECT m.*, p.display_name FROM (
                      SELECT a.id, j.id AS job_id, j.title, j.category_code, j.client_id,
                             round({WHOLE_PAY})::bigint AS pay, j.completed_at, a.pay_received_at
                      {_MINE} AND j.completed_at >= :start AND j.completed_at < :end
                    ) m LEFT JOIN identity.public_profiles p ON p.id = m.client_id
                    ORDER BY m.completed_at DESC, m.id
                    """
                ),
                params,
            ).all()
            all_time = s.execute(
                text(
                    f"SELECT min(j.completed_at) AS first, coalesce(sum(round({WHOLE_PAY})) "
                    "FILTER (WHERE j.completed_at < :start AND a.pay_received_at IS NULL), 0) "
                    f"AS before {_MINE}"
                ),
                {"u": user_id, "start": month.start},
            ).one()
        items = [
            EarnedGig(
                application_id=r.id,
                job_id=r.job_id,
                title=r.title,
                category=r.category_code,
                client_name=r.display_name,
                pay_paise=int(r.pay),
                completed_at=r.completed_at,
                received_at=r.pay_received_at,
            )
            for r in rows
        ]
        earned = sum(i.pay_paise for i in items)
        received = sum(i.pay_paise for i in items if i.received_at)
        return Earnings(
            month=month.label,
            first_month=month_of(all_time.first) if all_time.first else None,
            items=items,
            earned_paise=earned,
            received_paise=received,
            to_collect_paise=earned - received,
            to_collect_before_paise=int(all_time.before),
        )

    def set_received(self, user_id: uuid.UUID, application_id: uuid.UUID, received: bool) -> None:
        """Again = no change: the first time is kept."""
        with self._sf.begin() as s:
            status = s.execute(
                text(
                    "SELECT status FROM jobs.applications "
                    "WHERE id = :a AND freelancer_id = :u FOR UPDATE"
                ),
                {"a": application_id, "u": user_id},
            ).scalar()
            if status is None:
                raise NotFound("application")
            if status != "completed":
                raise GigNotFinished("this gig isn't finished yet")
            s.execute(
                text(
                    "UPDATE jobs.applications SET pay_received_at = CASE WHEN :on "
                    "THEN coalesce(pay_received_at, now()) END WHERE id = :a"
                ),
                {"on": received, "a": application_id},
            )
