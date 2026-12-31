"""Safety bounded context: reports, blocks, suspensions (BR-15 & BR-20)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent


class ReportReason(StrEnum):
    NO_SHOW = "no_show"
    HARASSMENT = "harassment"
    FRAUD = "fraud"
    UNSAFE = "unsafe"
    FAKE_PROFILE = "fake_profile"
    FEE_BYPASS = "fee_bypass"
    OTHER = "other"


class DisputeKind(StrEnum):
    UNLOCK_REFUND = "unlock_refund"
    NOT_PAID = "not_paid"
    NO_SHOW = "no_show"
    GIG_DIFFERENT = "gig_different"
    OTHER = "other"
    # Not about a gig (A2): anyone with an account may ask, also while suspended.
    APPEAL = "appeal"  # a suspension or an apply ban
    ID_CHECK = "id_check"
    PAYMENT = "payment"
    ACCOUNT = "account"
    APP = "app"  # the app itself, or anything else


ACCOUNT_KINDS = frozenset(
    {
        DisputeKind.APPEAL,
        DisputeKind.ID_CHECK,
        DisputeKind.PAYMENT,
        DisputeKind.ACCOUNT,
        DisputeKind.APP,
    }
)


class ReportStatus(StrEnum):
    OPEN = "open"
    ACTIONED = "actioned"
    DISMISSED = "dismissed"


@dataclass
class Report:
    id: uuid.UUID
    reporter_id: uuid.UUID
    reported_user_id: uuid.UUID
    reason: ReportReason
    job_id: uuid.UUID | None = None
    details: str | None = None
    status: ReportStatus = ReportStatus.OPEN
    resolved_by: uuid.UUID | None = None
    resolved_at: datetime | None = None
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        if self.reporter_id == self.reported_user_id:
            raise DomainError("cannot report yourself")
        if self.details is not None and len(self.details) > 1000:
            raise DomainError("details must be <= 1000 characters")

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    def resolve(self, staff_id: uuid.UUID, actioned: bool, now: datetime) -> None:
        if self.status is not ReportStatus.OPEN:
            raise Conflict("report already resolved")
        self.status = ReportStatus.ACTIONED if actioned else ReportStatus.DISMISSED
        self.resolved_by = staff_id
        self.resolved_at = now


@dataclass(frozen=True)
class Block:
    blocker_id: uuid.UUID
    blocked_id: uuid.UUID
    created_at: datetime

    def __post_init__(self) -> None:
        if self.blocker_id == self.blocked_id:
            raise DomainError("cannot block yourself")


@dataclass
class Suspension:
    id: uuid.UUID
    user_id: uuid.UUID
    reason: str
    created_by: uuid.UUID
    starts_at: datetime
    ends_at: datetime | None = None
    lifted_at: datetime | None = None

    def is_active(self, now: datetime) -> bool:
        if self.lifted_at is not None:
            return False
        return self.ends_at is None or now < self.ends_at
