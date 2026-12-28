"""Test helper: move a gig in time. Tests post gigs for tomorrow (the server asks for a start in the
future), but a gig can only be marked done once it has started."""

from __future__ import annotations

import uuid
from datetime import timedelta

from tests.test_unlocks import _sql


def starts_in(job_id: str, delta: timedelta) -> None:
    """The gig starts this long from now (negative = it began before) and keeps its length."""
    _sql(
        "update jobs.jobs set starts_at = now() + $2::interval, "
        "ends_at = now() + $2::interval + (ends_at - starts_at) where id = $1",
        uuid.UUID(job_id),
        delta,
    )


def begin(job_id: str) -> None:
    starts_in(job_id, timedelta(minutes=-40))
