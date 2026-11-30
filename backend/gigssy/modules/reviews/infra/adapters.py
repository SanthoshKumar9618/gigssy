"""In-memory ratings repository."""

from __future__ import annotations

import uuid

from gigssy.modules.reviews.domain.models import Rating


class InMemoryRatingRepository:
    def __init__(self) -> None:
        self.rows: list[Rating] = []

    def exists(self, job_id: uuid.UUID, rater_id: uuid.UUID, ratee_id: uuid.UUID) -> bool:
        return any(
            r.job_id == job_id and r.rater_id == rater_id and r.ratee_id == ratee_id
            for r in self.rows
        )

    def save(self, rating: Rating) -> None:
        self.rows.append(rating)

    def for_ratee(self, ratee_id: uuid.UUID) -> list[Rating]:
        return [r for r in self.rows if r.ratee_id == ratee_id]
