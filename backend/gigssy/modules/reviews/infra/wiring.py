"""Composition root for Reviews (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.reviews.application.moderation import ModerateRating
from gigssy.modules.reviews.application.ratings import RatingFactsLookup, Ratings
from gigssy.modules.reviews.infra.postgres import SHOWN, WORDS, SqlReviewsUoW
from gigssy.shared.kernel import Clock, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass
class ReviewsServices:
    session_factory: sessionmaker[Session]
    facts: RatingFactsLookup  # Jobs: who completed what, and when
    clock: Clock = field(default_factory=SystemClock)

    def ratings(self) -> Ratings:
        return Ratings(lambda: SqlReviewsUoW(self.session_factory), self.facts, self.clock)

    def moderate(self) -> ModerateRating:
        return ModerateRating(lambda: SqlReviewsUoW(self.session_factory), self.clock)

    def received_by(self, user_id: uuid.UUID) -> list[tuple[uuid.UUID, int]]:
        """Jobs' "your performance" (6.9): it knows which side of the gig each one was for."""
        with SqlReviewsUoW(self.session_factory) as uow:
            return uow.ratings.received_by(user_id)

    def five_stars_from(self, rater_id: uuid.UUID) -> list[tuple[uuid.UUID, uuid.UUID]]:
        """Jobs' favourites (6.8): (gig, person) pairs."""
        with SqlReviewsUoW(self.session_factory) as uow:
            return uow.ratings.five_stars_from(rater_id)

    def rated(self, job_id: uuid.UUID) -> bool:
        """Did anybody rate somebody on this gig? Jobs asks before a gig is put back (A6)."""
        with SqlReviewsUoW(self.session_factory) as uow:
            return uow.ratings.any_for_job(job_id)

    # -- DPDP (Phase 4d)
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Ratings stay (other people's averages depend on them, doc 4); the free-text
        comments they wrote are removed."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text("UPDATE reviews.ratings SET comment = NULL WHERE rater_id = :u"),
                {"u": user_id},
            )

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:

            def q(sql: str) -> list[dict[str, object]]:
                return [dict(r) for r in s.execute(text(sql), {"u": user_id}).mappings()]

            return {
                "ratings_given": q(
                    "SELECT job_id, stars, comment, created_at FROM reviews.ratings "
                    "WHERE rater_id = :u"
                ),
                "ratings_received": q(
                    # What the app shows them: someone else's words staff hid stay hidden.
                    f"SELECT job_id, stars, {WORDS} AS comment, created_at FROM reviews.ratings "
                    f"WHERE ratee_id = :u AND {SHOWN}"
                ),
            }


def build_reviews(
    session_factory: sessionmaker[Session], facts: RatingFactsLookup
) -> ReviewsServices:
    return ReviewsServices(session_factory, facts)
