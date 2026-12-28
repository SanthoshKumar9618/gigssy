"""When a worker can work (redesign 6.9). It decides which new-gig alerts they get, and whether
their profile says "available today". It never stops them from applying."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from gigssy.modules.notifications.domain.models import IST
from gigssy.shared.kernel import DomainError

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
PARTS = {"morning": (6, 12), "afternoon": (12, 17), "evening": (17, 22)}  # hours in India
SLOTS = tuple(f"{day}_{part}" for day in DAYS for part in PARTS)
MAX_BREAK = timedelta(days=366)


def slot_of(at: datetime) -> str | None:
    """The square of the week a gig starts in; None at night."""
    local = at.astimezone(IST)
    for part, (start, end) in PARTS.items():
        if start <= local.hour < end:
            return f"{DAYS[local.weekday()]}_{part}"
    return None


@dataclass(frozen=True)
class Availability:
    user_id: uuid.UUID
    week: frozenset[str] = frozenset()  # empty = any time
    free_on: date | None = None
    paused_from: date | None = None
    paused_to: date | None = None  # the last day of the break

    def __post_init__(self) -> None:
        if not self.week <= set(SLOTS):
            raise DomainError("unknown time in the week")
        if (self.paused_from is None) != (self.paused_to is None):
            raise DomainError("set both paused_from and paused_to, or neither")
        if self.paused_from and self.paused_to:
            if self.paused_to < self.paused_from:
                raise DomainError("the break ends before it starts")
            if self.paused_to - self.paused_from > MAX_BREAK:
                raise DomainError("a break can be at most a year")

    def paused(self, now: datetime) -> bool:
        today = now.astimezone(IST).date()
        return bool(
            self.paused_from and self.paused_to and self.paused_from <= today <= self.paused_to
        )

    def free_today(self, now: datetime) -> bool:
        return self.free_on == now.astimezone(IST).date() and not self.paused(now)

    def wants_alert(self, starts_at: datetime, now: datetime) -> bool:
        """ "Available today" counts for every gig that starts today, whatever the usual week."""
        if self.paused(now):
            return False
        if not self.week:
            return True
        if self.free_today(now) and starts_at.astimezone(IST).date() == self.free_on:
            return True
        return slot_of(starts_at) in self.week


def to_mask(week: frozenset[str]) -> int:
    return sum(1 << i for i, slot in enumerate(SLOTS) if slot in week)


def from_mask(mask: int) -> frozenset[str]:
    return frozenset(slot for i, slot in enumerate(SLOTS) if mask >> i & 1)
