"""One month of a person's own gigs, for the calendar page (2 Jan 2027).

Nothing new is stored: it reads the gigs they work on, the gigs they posted and the gigs they saved.
A gig stands on the day it starts in India. The Money page counts by the day the client marked the
gig done, so a gig of the 31st finished on the 1st is in another month there.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.jobs.infra.postgres import WHOLE_PAY
from gigssy.shared.months import Month, month_of

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

# Said no to, or taken back: not part of what the person did or will do.
_MY_WORK = "a.freelancer_id = :u AND a.status NOT IN ('declined', 'withdrawn')"
_COLUMNS = f"""j.id AS job_id, j.title, j.category_code, j.area_label, j.status AS job_status,
    j.starts_at, j.ends_at, round({WHOLE_PAY})::bigint AS pay"""
_IN_MONTH = "j.starts_at >= :start AND j.starts_at < :end"


@dataclass(frozen=True)
class CalendarGig:
    kind: str  # work | posted | saved
    job_id: uuid.UUID
    title: str
    category: str
    area_label: str
    job_status: str
    application_status: str | None  # only for work
    starts_at: datetime
    ends_at: datetime
    pay_paise: int


@dataclass(frozen=True)
class CalendarMonth:
    month: str
    first_month: str | None
    items: list[CalendarGig]


class SqlCalendar:
    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._sf = session_factory

    def of(self, user_id: uuid.UUID, month: Month, hidden: frozenset[uuid.UUID]) -> CalendarMonth:
        """``hidden``: people blocked either way. Their gigs leave the saved ones, as in the list
        of saved gigs; gigs already worked on together stay."""
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"""
                    SELECT 'work' AS kind, a.status AS application_status, {_COLUMNS}
                    FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id
                    WHERE {_MY_WORK} AND {_IN_MONTH}
                    UNION ALL
                    SELECT 'posted', NULL, {_COLUMNS}
                    FROM jobs.jobs j WHERE j.client_id = :u AND {_IN_MONTH}
                    UNION ALL
                    SELECT 'saved', NULL, {_COLUMNS}
                    FROM jobs.saved_jobs v JOIN jobs.jobs j ON j.id = v.job_id
                    WHERE v.user_id = :u AND {_IN_MONTH}
                      AND j.status = 'open' AND j.hidden_at IS NULL
                      AND NOT (j.client_id = ANY(CAST(:hidden AS uuid[])))
                      AND NOT EXISTS (SELECT 1 FROM jobs.applications a
                                      WHERE a.job_id = j.id AND {_MY_WORK})
                    ORDER BY starts_at, job_id
                    """
                ),
                {
                    "u": user_id,
                    "start": month.start,
                    "end": month.end,
                    "hidden": [str(h) for h in hidden],
                },
            ).all()
            first = s.execute(
                text(
                    f"""
                    SELECT least(
                      (SELECT min(j.starts_at) FROM jobs.applications a
                       JOIN jobs.jobs j ON j.id = a.job_id WHERE {_MY_WORK}),
                      (SELECT min(j.starts_at) FROM jobs.jobs j WHERE j.client_id = :u))
                    """
                ),
                {"u": user_id},
            ).scalar()
        return CalendarMonth(
            month=month.label,
            first_month=month_of(first) if first else None,
            items=[
                CalendarGig(
                    kind=r.kind,
                    job_id=r.job_id,
                    title=r.title,
                    category=r.category_code,
                    area_label=r.area_label,
                    job_status=r.job_status,
                    application_status=r.application_status,
                    starts_at=r.starts_at,
                    ends_at=r.ends_at,
                    pay_paise=int(r.pay),
                )
                for r in rows
            ],
        )
