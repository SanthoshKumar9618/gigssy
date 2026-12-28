"""Staff hide a rating that breaks the rules, or decide it stays (redesign 6.10)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from gigssy.shared.audit import AuditEntry
from gigssy.shared.kernel import Clock, DomainEvent, Forbidden, NotFound


@dataclass
class ModerateRating:
    uow_factory: Callable[[], Any]
    clock: Clock

    def __call__(
        self, staff_id: uuid.UUID, rating_id: uuid.UUID, decision: str, note: str, ip: str | None
    ) -> None:
        with self.uow_factory() as uow:
            row = uow.ratings.for_update(rating_id)
            if row is None:
                raise NotFound("rating")
            if staff_id in (row.rater_id, row.ratee_id):
                raise Forbidden("this rating is about you; another admin has to decide")
            if row.moderation == decision:
                return  # a second tap: nothing new to write down
            uow.ratings.moderate(rating_id, decision, staff_id, self.clock.now())
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    f"rating.{decision}",
                    "rating",
                    rating_id,
                    {"before": row.moderation, "stars": row.stars, "note": note},
                    ip,
                )
            )
            # The average on the profile (Identity) is worked out again.
            uow.outbox.add(
                [DomainEvent("RatingModerated", rating_id, {"ratee_id": str(row.ratee_id)})]
            )
            uow.commit()
