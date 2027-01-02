"""Worker, every 5 minutes: ``GigSoon`` for gigs with hired people that start within 2 hours.

One event per gig and start time. Its id is made from both, and the outbox allows each id once, so
no extra column is needed: a second round finds it there, and a start that moved gives a new id.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.shared.kernel import DomainEvent
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

BEFORE = timedelta(hours=2)


def soon_id(job_id: uuid.UUID, starts_at: datetime) -> uuid.UUID:
    return uuid.uuid5(job_id, f"GigSoon:{int(starts_at.timestamp())}")


@dataclass
class RemindHired:
    session_factory: sessionmaker[Session]

    def __call__(self, now: datetime) -> int:
        with self.session_factory.begin() as s:
            # One worker at a time; another one leaves it to the next round.
            if not s.scalar(text("SELECT pg_try_advisory_xact_lock(hashtext('jobs.gig_soon'))")):
                return 0
            due = s.execute(
                text(
                    # Not for somebody hired inside the 2 hours: they have just been told.
                    # ends_at adds nothing but the index jobs_expiry (live gigs only): without it
                    # every old gig is read each time.
                    """
                    SELECT j.id, j.client_id, j.title, j.area_label, j.starts_at,
                           array_agg(a.freelancer_id::text ORDER BY a.freelancer_id) AS workers
                    FROM jobs.jobs j JOIN jobs.applications a ON a.job_id = j.id
                    WHERE j.status IN ('open', 'filled') AND j.hidden_at IS NULL
                      AND j.ends_at > :now
                      AND j.starts_at > :now AND j.starts_at <= :until
                      AND a.status IN ('accepted', 'unlocked')
                      AND a.decided_at < j.starts_at - make_interval(secs => :before)
                    GROUP BY j.id
                    """
                ),
                {"now": now, "until": now + BEFORE, "before": BEFORE.total_seconds()},
            ).all()
            ids = {soon_id(r.id, r.starts_at): r for r in due}
            if not ids:
                return 0
            told = set(
                s.scalars(
                    text("SELECT event_id FROM ops.outbox WHERE event_id = ANY(:ids)"),
                    {"ids": list(ids)},
                )
            )
            events = [
                DomainEvent(
                    "GigSoon",
                    r.id,
                    {
                        "job_id": str(r.id),
                        "client_id": str(r.client_id),
                        "title": r.title,
                        "area_label": r.area_label,
                        "starts_at": r.starts_at.isoformat(),
                        "freelancer_ids": ",".join(r.workers),
                        "workers": str(len(r.workers)),
                    },
                    event_id=event_id,
                )
                for event_id, r in ids.items()
                if event_id not in told
            ]
            if events:
                SqlOutbox(s, aggregate_type="Job").add(events)
            return len(events)
