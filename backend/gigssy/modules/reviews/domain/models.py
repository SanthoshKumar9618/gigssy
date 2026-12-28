"""Reviews bounded context: bidirectional ratings & 72h rating window (BR-16)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from gigssy.shared.kernel import Conflict, DomainError

RATING_WINDOW = timedelta(hours=72)


@dataclass(frozen=True)
class Rating:
    id: uuid.UUID
    job_id: uuid.UUID
    rater_id: uuid.UUID
    ratee_id: uuid.UUID
    stars: int
    comment: str | None
    created_at: datetime

    def __post_init__(self) -> None:
        if not 1 <= self.stars <= 5:
            raise DomainError("stars must be 1..5")
        if self.rater_id == self.ratee_id:
            raise DomainError("cannot rate yourself")
        if self.comment is not None and len(self.comment) > 500:
            raise DomainError("comment exceeds 500 characters")


def assert_rating_window_open(completed_at: datetime, now: datetime) -> None:
    """BR-16: Ratings open for 72 h after gig completion."""
    if now > completed_at + RATING_WINDOW:
        raise Conflict("rating window closed after 72 hours")
