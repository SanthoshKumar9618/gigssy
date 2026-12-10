"""Postgres adapter for Reviews (doc 4: reviews.ratings)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


class SqlRatings:
    def __init__(self, session: Session) -> None:
        self._s = session

    def insert(
        self,
        rating_id: uuid.UUID,
        job_id: uuid.UUID,
        rater_id: uuid.UUID,
        ratee_id: uuid.UUID,
        stars: int,
        comment: str | None,
        at: datetime,
    ) -> bool:
        """False = this rater already rated this person for this job (UNIQUE)."""
        row = self._s.execute(
            text(
                """
                INSERT INTO reviews.ratings (id, job_id, rater_id, ratee_id, stars, comment,
                                             created_at)
                VALUES (:id, :job, :rater, :ratee, :stars, :comment, :at)
                ON CONFLICT (job_id, rater_id, ratee_id) DO NOTHING RETURNING id
                """
            ),
            {
                "id": rating_id,
                "job": job_id,
                "rater": rater_id,
                "ratee": ratee_id,
                "stars": stars,
                "comment": comment,
                "at": at,
            },
        ).first()
        return row is not None

    def summary(self, user_id: uuid.UUID) -> tuple[float | None, int]:
        r = (
            self._s.execute(
                text(
                    "SELECT round(avg(stars)::numeric, 2) AS avg, count(*) AS n "
                    "FROM reviews.ratings WHERE ratee_id = :u"
                ),
                {"u": user_id},
            )
            .mappings()
            .one()
        )
        return (None if r["avg"] is None else float(r["avg"]), int(r["n"]))

    def received(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        return [
            dict(r)
            for r in self._s.execute(
                text(
                    """
                    SELECT r.stars, r.comment, r.created_at, p.display_name AS rater_name
                    FROM reviews.ratings r
                    LEFT JOIN identity.public_profiles p ON p.id = r.rater_id
                    WHERE r.ratee_id = :u ORDER BY r.created_at DESC LIMIT :n
                    """
                ),
                {"u": user_id, "n": limit},
            ).mappings()
        ]

    def mine_for_job(self, job_id: uuid.UUID, rater_id: uuid.UUID) -> list[uuid.UUID]:
        return list(
            self._s.execute(
                text("SELECT ratee_id FROM reviews.ratings WHERE job_id = :j AND rater_id = :r"),
                {"j": job_id, "r": rater_id},
            ).scalars()
        )


class SqlReviewsUoW:
    ratings: SqlRatings
    outbox: SqlOutbox

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlReviewsUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.ratings = SqlRatings(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Rating")
        return self

    def __exit__(self, *exc: object) -> None:
        assert self._session is not None
        try:
            if not self._committed:
                self._session.rollback()
        finally:
            self._session.close()
            self._session = None

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()
        self._committed = True
