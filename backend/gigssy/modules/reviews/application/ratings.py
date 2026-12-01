"""Phase 4b: ratings on Postgres (BR-16: open for 72 h after completion; one per side per job).

Who may rate whom on a job (facts come from Jobs through the composition root):
* the client <-> each freelancer whose application ended 'completed';
* nobody else (a no-show is handled by BR-15 strikes, not by a 1-star rating);
* only while the job is completed and ``completed_at + 72 h`` hasn't passed.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from gigssy.modules.reviews.domain.models import Rating, assert_rating_window_open
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, Forbidden, NotFound, new_id


class AlreadyRated(Conflict):
    code = "ALREADY_RATED"


class NotRateable(Forbidden):
    code = "NOT_RATEABLE"


class RatingsStore(Protocol):
    def insert(
        self,
        rating_id: uuid.UUID,
        job_id: uuid.UUID,
        rater_id: uuid.UUID,
        ratee_id: uuid.UUID,
        stars: int,
        comment: str | None,
        at: datetime,
    ) -> bool: ...
    def summary(self, user_id: uuid.UUID) -> tuple[float | None, int]: ...
    def received(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]: ...
    def mine_for_job(self, job_id: uuid.UUID, rater_id: uuid.UUID) -> list[uuid.UUID]: ...


class ReviewsUnitOfWork(Protocol):
    @property
    def ratings(self) -> RatingsStore: ...
    @property
    def outbox(self) -> Any: ...
    def __enter__(self) -> ReviewsUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


RatingFactsLookup = Callable[[uuid.UUID], Any]  # job_id -> RatingFacts | None (Jobs)


def _pairs(facts: Any) -> set[tuple[uuid.UUID, uuid.UUID]]:
    """Allowed (rater, ratee) pairs: client <-> each completed freelancer, both ways."""
    out: set[tuple[uuid.UUID, uuid.UUID]] = set()
    for f in facts.completed_freelancers:
        out.add((facts.client_id, f))
        out.add((f, facts.client_id))
    return out


@dataclass(frozen=True)
class RatingView:
    rating_id: uuid.UUID
    job_id: uuid.UUID
    ratee_id: uuid.UUID
    stars: int


@dataclass
class Ratings:
    uow_factory: Callable[[], ReviewsUnitOfWork]
    facts: RatingFactsLookup
    clock: Clock

    def submit(
        self,
        job_id: uuid.UUID,
        rater_id: uuid.UUID,
        ratee_id: uuid.UUID,
        stars: int,
        comment: str | None,
    ) -> RatingView:
        facts = self.facts(job_id)
        if facts is None:
            raise NotFound("job")
        if facts.status != "completed" or facts.completed_at is None:
            raise NotRateable("ratings open once the client marks the gig completed")
        if (rater_id, ratee_id) not in _pairs(facts):
            raise NotRateable("you can only rate the other side of a gig you completed")
        now = self.clock.now()
        assert_rating_window_open(facts.completed_at, now)  # BR-16: 72 h
        rating = Rating(new_id(), job_id, rater_id, ratee_id, stars, comment, now)  # 1..5, <=500
        with self.uow_factory() as uow:
            if not uow.ratings.insert(rating.id, job_id, rater_id, ratee_id, stars, comment, now):
                raise AlreadyRated("you already rated this person for this gig")
            uow.outbox.add(
                [
                    DomainEvent(
                        "RatingSubmitted",
                        rating.id,
                        {
                            "job_id": str(job_id),
                            "rater_id": str(rater_id),
                            "ratee_id": str(ratee_id),
                            "stars": str(stars),
                        },
                    )
                ]
            )
            uow.commit()
        return RatingView(rating.id, job_id, ratee_id, stars)

    def pending_for(self, job_id: uuid.UUID, rater_id: uuid.UUID) -> list[uuid.UUID]:
        """Who this user can still rate on this job (for the app's 'rate your gig' screen)."""
        facts = self.facts(job_id)
        if facts is None or facts.status != "completed" or facts.completed_at is None:
            return []
        try:
            assert_rating_window_open(facts.completed_at, self.clock.now())
        except Conflict:
            return []
        with self.uow_factory() as uow:
            done = set(uow.ratings.mine_for_job(job_id, rater_id))
        return sorted(
            (ratee for rater, ratee in _pairs(facts) if rater == rater_id and ratee not in done),
            key=str,
        )

    def summary(self, user_id: uuid.UUID) -> tuple[float | None, int]:
        with self.uow_factory() as uow:
            return uow.ratings.summary(user_id)

    def received(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        with self.uow_factory() as uow:
            return uow.ratings.received(user_id, limit)
