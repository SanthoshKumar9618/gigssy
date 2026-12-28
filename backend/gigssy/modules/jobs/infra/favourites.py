"""People a client rated 5 stars and may invite first (redesign 6.8).

Nothing is stored: a favourite is somebody who finished a gig of this client and whose newest
rating from them is 5 stars. A later, lower rating takes them off the list by itself. Reviews owns
the ratings, so they come in through ``FiveStars`` (composition root)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

# client -> (gig, worker) of every pair whose newest rating from this client is 5 stars
FiveStars = Callable[[uuid.UUID], list[tuple[uuid.UUID, uuid.UUID]]]


@dataclass(frozen=True)
class Favourite:
    user_id: uuid.UUID
    display_name: str
    rating_avg: float | None
    gigs_with_me: int
    last_gig_at: datetime


@dataclass
class SqlFavourites:
    session_factory: sessionmaker[Session]
    five_stars: FiveStars

    def of(self, client_id: uuid.UUID, hidden: frozenset[uuid.UUID]) -> list[Favourite]:
        """Last worked together first. Without blocked (either way), suspended or deleted people:
        ``public_profiles`` leaves the last two out."""
        pairs = self.five_stars(client_id)
        if not pairs:
            return []
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    """
                    SELECT p.id, p.display_name, p.rating_avg, count(*) AS gigs,
                           max(j.completed_at) AS last_at
                    FROM jobs.applications a
                    JOIN jobs.jobs j ON j.id = a.job_id
                    JOIN identity.public_profiles p ON p.id = a.freelancer_id
                    WHERE j.client_id = :c AND a.status = 'completed'
                      AND NOT (p.id = ANY(CAST(:hidden AS uuid[])))
                      -- the 5 stars were for a gig they did for me, not one I did for them
                      AND EXISTS (
                        SELECT 1
                        FROM unnest(CAST(:gigs AS uuid[]), CAST(:people AS uuid[])) f(gig, person)
                        JOIN jobs.jobs mine ON mine.id = f.gig AND mine.client_id = :c
                        WHERE f.person = p.id)
                    GROUP BY p.id, p.display_name, p.rating_avg
                    ORDER BY last_at DESC, p.id
                    """
                ),
                {
                    "c": client_id,
                    "hidden": [str(h) for h in hidden],
                    "gigs": [str(g) for g, _ in pairs],
                    "people": [str(p) for _, p in pairs],
                },
            ).all()
        return [
            Favourite(
                r.id,
                r.display_name,
                None if r.rating_avg is None else float(r.rating_avg),
                int(r.gigs),
                r.last_at,
            )
            for r in rows
        ]
