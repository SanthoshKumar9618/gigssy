"""Reviews use cases and ports."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from gigssy.modules.reviews import RatingSummaryDTO
from gigssy.modules.reviews.domain.models import Rating, assert_rating_window_open
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, new_id
from gigssy.shared.outbox import EventOutbox


class RatingRepository(Protocol):
    def exists(self, job_id: uuid.UUID, rater_id: uuid.UUID, ratee_id: uuid.UUID) -> bool: ...
    def save(self, rating: Rating) -> None: ...
    def for_ratee(self, ratee_id: uuid.UUID) -> list[Rating]: ...


@dataclass(frozen=True)
class SubmitRatingCmd:
    job_id: uuid.UUID
    rater_id: uuid.UUID
    ratee_id: uuid.UUID
    stars: int
    comment: str | None
    completed_at: datetime


@dataclass
class SubmitRating:
    repo: RatingRepository
    outbox: EventOutbox
    clock: Clock

    def __call__(self, cmd: SubmitRatingCmd) -> Rating:
        now = self.clock.now()
        assert_rating_window_open(cmd.completed_at, now)
        if self.repo.exists(cmd.job_id, cmd.rater_id, cmd.ratee_id):
            raise Conflict("rating already submitted")
        rating = Rating(
            id=new_id(),
            job_id=cmd.job_id,
            rater_id=cmd.rater_id,
            ratee_id=cmd.ratee_id,
            stars=cmd.stars,
            comment=cmd.comment,
            created_at=now,
        )
        self.repo.save(rating)
        self.outbox.add(
            [
                DomainEvent(
                    "RatingSubmitted",
                    rating.id,
                    {
                        "job_id": str(cmd.job_id),
                        "rater_id": str(cmd.rater_id),
                        "ratee_id": str(cmd.ratee_id),
                        "stars": cmd.stars,
                    },
                )
            ]
        )
        return rating


@dataclass
class InProcessReviewsGateway:
    repo: RatingRepository

    def rating_summary(self, user_id: uuid.UUID) -> RatingSummaryDTO:
        items = self.repo.for_ratee(user_id)
        if not items:
            return RatingSummaryDTO(user_id=user_id, average=None, count=0)
        avg = round(sum(r.stars for r in items) / len(items), 2)
        return RatingSummaryDTO(user_id=user_id, average=avg, count=len(items))
