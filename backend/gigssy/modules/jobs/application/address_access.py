"""Who may see a gig's exact address before unlocking it (maps M6a, owner decision 22 Dec 2026).

The one place that decides: the gig page asks here, and so must anything else that would show
or use the exact pin of a gig the viewer hasn't unlocked (the route in M6b).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Protocol

from gigssy.modules.jobs.application.use_cases import ApplicantDirectory
from gigssy.modules.jobs.domain.models import JobStatus
from gigssy.shared.kernel import Clock, DomainError

# Different gigs per worker in 24 hours: plenty for finding work, too few to collect homes.
ADDRESSES_PER_DAY = 60
# The hired worker still has to get there (owner, 22 Dec 2026).
HIRED_SEES_IN = (JobStatus.OPEN, JobStatus.FILLED, JobStatus.IN_PROGRESS)


class HiddenBecause(StrEnum):
    UNLOCK = "unlock"  # the rule before M6a; also the answer for blocked people, who aren't told
    VERIFY_ID = "verify_id"
    CLOSED = "closed"
    DAILY_LIMIT = "daily_limit"
    SUSPENDED = "suspended"  # also takes back a contact that was already open


class AddressLocked(DomainError):
    code = "ADDRESS_LOCKED"
    http_status = 403


@dataclass(frozen=True)
class AddressFacts:
    job_id: uuid.UUID
    client_id: uuid.UUID
    status: str
    created_at: datetime
    ends_at: datetime
    viewer_hired: bool  # accepted by the client, not unlocked yet
    contact_open: bool = False  # unlocked: always shown, unless they are suspended


class AddressViews(Protocol):
    def record(self, viewer: uuid.UUID, job_id: uuid.UUID, limit: int | None) -> bool:
        """Log this view; False (nothing logged) when it would be one gig too many."""
        ...


@dataclass
class SeeAddress:
    directory: ApplicantDirectory
    views: AddressViews
    clock: Clock
    visible_from: datetime | None  # None = nobody sees it before the unlock

    def __call__(self, job: AddressFacts, viewer: uuid.UUID) -> HiddenBecause | None:
        """None = show it. The client never comes through here."""
        if job.contact_open:
            suspended = self.directory.profile_for(viewer, job.client_id).suspended
            return HiddenBecause.SUSPENDED if suspended else None
        # Older gigs keep the promise their client was given when posting.
        if self.visible_from is None or job.created_at < self.visible_from:
            return HiddenBecause.UNLOCK
        if job.viewer_hired:
            going_on = job.status in HIRED_SEES_IN
        else:
            going_on = job.status == JobStatus.OPEN and job.ends_at > self.clock.now()
        if not going_on:
            return HiddenBecause.CLOSED
        who = self.directory.profile_for(viewer, job.client_id)
        if who.suspended:
            return HiddenBecause.SUSPENDED
        if who.blocked_by_client:
            return HiddenBecause.UNLOCK
        if not who.kyc_verified:
            return HiddenBecause.VERIFY_ID
        limit = None if job.viewer_hired else ADDRESSES_PER_DAY  # never locked out of their job
        if not self.views.record(viewer, job.job_id, limit):
            return HiddenBecause.DAILY_LIMIT
        return None
