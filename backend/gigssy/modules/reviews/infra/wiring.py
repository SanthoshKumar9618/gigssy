"""Composition root for Reviews (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.reviews.application.ratings import RatingFactsLookup, Ratings
from gigssy.modules.reviews.infra.postgres import SqlReviewsUoW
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
                    "SELECT job_id, stars, comment, created_at FROM reviews.ratings "
                    "WHERE ratee_id = :u"
                ),
            }


def build_reviews(
    session_factory: sessionmaker[Session], facts: RatingFactsLookup
) -> ReviewsServices:
    return ReviewsServices(session_factory, facts)
