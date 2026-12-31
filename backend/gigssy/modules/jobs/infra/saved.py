"""Saved gigs in ``jobs.saved_jobs`` (redesign 6.5).

A gig that closes stays in the list for a day, so the person sees what became of it, and is then
left out; the daily clean-up (workers/retention.py) deletes the row by the same rule.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.jobs.domain.models import JobNotOpen
from gigssy.modules.jobs.infra.postgres import VISIBLE_TO_VIEWER
from gigssy.shared.kernel import Conflict, DomainEvent, NotFound
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

MAX_SAVED = 100
REMIND_BEFORE = timedelta(hours=2)  # the app says "2 hours before"
# Closed for more than a day; jobs.updated_at moves with every change of the gig.
_GONE = "(j.status <> 'open' AND j.updated_at < now() - interval '1 day')"


class SavedFull(Conflict):
    code = "SAVED_FULL"


@dataclass(frozen=True)
class SavedJob:
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    area_label: str
    status: str
    starts_at: datetime
    saved_at: datetime


class SqlSavedJobs:
    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._sf = session_factory

    def mine(self, user_id: uuid.UUID, hidden: frozenset[uuid.UUID]) -> list[SavedJob]:
        """Open gigs first, each group newest first. Without gigs of people blocked either way."""
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"""
                    SELECT j.id, j.title, j.category_code, j.pay_amount_paise, j.pay_unit,
                           j.area_label, j.status, j.starts_at, v.created_at AS saved_at
                    FROM jobs.saved_jobs v JOIN jobs.jobs j ON j.id = v.job_id
                    WHERE v.user_id = :u AND NOT {_GONE} AND j.hidden_at IS NULL
                      AND NOT (j.client_id = ANY(CAST(:hidden AS uuid[])))
                    ORDER BY (j.status = 'open') DESC, v.created_at DESC, j.id
                    """
                ),
                {"u": user_id, "hidden": [str(h) for h in hidden]},
            ).all()
        return [
            SavedJob(
                job_id=r.id,
                title=r.title,
                category=r.category_code,
                pay_paise=int(r.pay_amount_paise),
                pay_unit=r.pay_unit,
                area_label=r.area_label,
                status=r.status,
                starts_at=r.starts_at,
                saved_at=r.saved_at,
            )
            for r in rows
        ]

    def has(self, user_id: uuid.UUID, job_id: uuid.UUID) -> bool:
        with self._sf() as s:
            return bool(
                s.execute(
                    text("SELECT 1 FROM jobs.saved_jobs WHERE user_id = :u AND job_id = :j"),
                    {"u": user_id, "j": job_id},
                ).scalar()
            )

    def save(self, user_id: uuid.UUID, job_id: uuid.UUID) -> None:
        """Only open gigs of other people. Saving again changes nothing."""
        with self._sf.begin() as s:
            # One save at a time per person, or two at once could both be the last free place.
            s.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended('saved_jobs:' || :u, 0))"),
                {"u": str(user_id)},
            )
            job = s.execute(
                text(
                    "SELECT j.status, j.client_id, EXISTS (SELECT 1 FROM jobs.saved_jobs v "
                    "WHERE v.user_id = :u AND v.job_id = j.id) AS saved "
                    f"FROM jobs.jobs j WHERE j.id = :j AND {VISIBLE_TO_VIEWER}"
                ),
                {"u": user_id, "j": job_id, "viewer": user_id},
            ).one_or_none()
            if job is None:
                raise NotFound("job")
            if job.saved:
                return
            if job.client_id == user_id:
                raise Conflict("this is your own gig")
            if job.status != "open":
                raise JobNotOpen("this gig is no longer open")
            kept = s.execute(
                text(
                    "SELECT count(*) FROM jobs.saved_jobs v JOIN jobs.jobs j ON j.id = v.job_id "
                    f"WHERE v.user_id = :u AND NOT {_GONE}"
                ),
                {"u": user_id},
            ).scalar_one()
            if kept >= MAX_SAVED:
                raise SavedFull(f"at most {MAX_SAVED} saved gigs; remove one first")
            s.execute(
                text("INSERT INTO jobs.saved_jobs (user_id, job_id) VALUES (:u, :j)"),
                {"u": user_id, "j": job_id},
            )

    def remove(self, user_id: uuid.UUID, job_id: uuid.UUID) -> None:
        with self._sf.begin() as s:
            s.execute(
                text("DELETE FROM jobs.saved_jobs WHERE user_id = :u AND job_id = :j"),
                {"u": user_id, "j": job_id},
            )

    def erase(self, user_id: uuid.UUID) -> None:
        with self._sf.begin() as s:
            s.execute(text("DELETE FROM jobs.saved_jobs WHERE user_id = :u"), {"u": user_id})


@dataclass
class RemindSaved:
    """Worker, every 5 minutes: ``SavedGigSoon`` for saved gigs that start within 2 hours.

    Not for a gig that is full, one the person already answered, one saved inside those 2 hours
    (they have just looked at it), or one of somebody blocked since. Marking the row and writing
    the event are one transaction, and SKIP LOCKED keeps two workers off the same row."""

    session_factory: sessionmaker[Session]
    hidden: Callable[[uuid.UUID], frozenset[uuid.UUID]]
    batch: int = 200

    def __call__(self, now: datetime) -> int:
        with self.session_factory.begin() as s:
            due = s.execute(
                text(
                    """
                    SELECT v.user_id, j.id, j.client_id, j.title, j.starts_at,
                           j.slots - j.filled_slots AS places
                    FROM jobs.saved_jobs v JOIN jobs.jobs j ON j.id = v.job_id
                    WHERE j.status = 'open' AND j.hidden_at IS NULL
                      AND j.starts_at > :now AND j.starts_at <= :until
                      AND v.reminded_for IS DISTINCT FROM j.starts_at
                      AND v.created_at < j.starts_at - make_interval(secs => :before)
                      AND NOT EXISTS (SELECT 1 FROM jobs.applications a
                                      WHERE a.job_id = j.id AND a.freelancer_id = v.user_id)
                    ORDER BY j.starts_at, v.user_id
                    LIMIT :n
                    FOR UPDATE OF v SKIP LOCKED
                    """
                ),
                {
                    "now": now,
                    "until": now + REMIND_BEFORE,
                    "before": REMIND_BEFORE.total_seconds(),
                    "n": self.batch,
                },
            ).all()
            sent = 0
            for r in due:
                s.execute(
                    text(
                        "UPDATE jobs.saved_jobs SET reminded_for = :at "
                        "WHERE user_id = :u AND job_id = :j"
                    ),
                    {"at": r.starts_at, "u": r.user_id, "j": r.id},
                )
                if r.client_id in self.hidden(r.user_id):
                    continue
                SqlOutbox(s, aggregate_type="Job").add(
                    [
                        DomainEvent(
                            "SavedGigSoon",
                            r.id,
                            {
                                "user_id": str(r.user_id),
                                "job_id": str(r.id),
                                "title": r.title,
                                "starts_at": r.starts_at.isoformat(),
                                "places": int(r.places),
                            },
                        )
                    ]
                )
                sent += 1
        return sent
