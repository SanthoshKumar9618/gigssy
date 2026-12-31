"""Postgres adapter for Reviews (doc 4: reviews.ratings)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

# Staff decisions (6.10). Every read that shows or counts ratings uses these two.
SHOWN = "moderation IS DISTINCT FROM 'hidden'"
WORDS = "CASE WHEN moderation = 'comment_hidden' THEN NULL ELSE comment END"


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
                    "FROM reviews.ratings WHERE ratee_id = :u AND " + SHOWN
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
                    f"""
                    SELECT r.stars, {WORDS} AS comment, r.created_at, p.display_name AS rater_name
                    FROM reviews.ratings r
                    LEFT JOIN identity.public_profiles p ON p.id = r.rater_id
                    WHERE r.ratee_id = :u AND {SHOWN} ORDER BY r.created_at DESC LIMIT :n
                    """
                ),
                {"u": user_id, "n": limit},
            ).mappings()
        ]

    def received_by(self, user_id: uuid.UUID) -> list[tuple[uuid.UUID, int]]:
        """(gig, stars) of every rating this person got."""
        rows = self._s.execute(
            text("SELECT job_id, stars FROM reviews.ratings WHERE ratee_id = :u AND " + SHOWN),
            {"u": user_id},
        ).all()
        return [(r.job_id, r.stars) for r in rows]

    def five_stars_from(self, rater_id: uuid.UUID) -> list[tuple[uuid.UUID, uuid.UUID]]:
        """(gig, person) where the newest rating this person got from ``rater_id``
        is 5 stars. Newest per person: a lower one later counts."""
        rows = self._s.execute(
            text(
                "SELECT job_id, ratee_id FROM ("
                "  SELECT DISTINCT ON (ratee_id) job_id, ratee_id, stars FROM reviews.ratings"
                f"  WHERE rater_id = :r AND {SHOWN} ORDER BY ratee_id, created_at DESC, id) newest "
                "WHERE stars = 5"
            ),
            {"r": rater_id},
        ).all()
        return [(r.job_id, r.ratee_id) for r in rows]

    def for_update(self, rating_id: uuid.UUID) -> Any:
        return self._s.execute(
            text(
                "SELECT rater_id, ratee_id, stars, moderation FROM reviews.ratings "
                "WHERE id = :id FOR UPDATE"
            ),
            {"id": rating_id},
        ).first()

    def moderate(self, rating_id: uuid.UUID, decision: str, by: uuid.UUID, at: datetime) -> None:
        self._s.execute(
            text(
                "UPDATE reviews.ratings SET moderation = :d, moderated_by = :by, "
                "moderated_at = :at WHERE id = :id"
            ),
            {"id": rating_id, "d": decision, "by": by, "at": at},
        )

    def any_for_job(self, job_id: uuid.UUID) -> bool:
        return bool(
            self._s.execute(
                text("SELECT EXISTS (SELECT 1 FROM reviews.ratings WHERE job_id = :j)"),
                {"j": job_id},
            ).scalar_one()
        )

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
    audit: SqlAuditLog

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
        self.audit = SqlAuditLog(self._session)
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
