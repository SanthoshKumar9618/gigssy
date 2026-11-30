"""Reviews public module interface and DTOs (doc 3 & 6)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class RatingSummaryDTO:
    user_id: uuid.UUID
    average: float | None
    count: int


class ReviewsGateway(Protocol):
    def rating_summary(self, user_id: uuid.UUID) -> RatingSummaryDTO: ...
