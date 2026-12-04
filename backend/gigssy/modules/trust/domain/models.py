"""Trust bounded context: KYC submission & police check aggregates (no full Aadhaar stored)."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from enum import StrEnum

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent

_LAST4_RE = re.compile(r"^[0-9A-Z]{4}$")


KYC_CONSENT_PURPOSE = "kyc_processing"


class KycConsentRequired(DomainError):
    """DPDP: no KYC processing without the person's active, purpose-bound consent."""

    code = "KYC_CONSENT_REQUIRED"
    http_status = 422


class KycMediaInvalid(DomainError):
    """A referenced photo is missing, belongs to someone else, or is in the wrong slot."""

    code = "KYC_MEDIA_INVALID"
    http_status = 422


class IdType(StrEnum):
    AADHAAR = "aadhaar"
    PAN = "pan"
    DRIVING_LICENCE = "driving_licence"
    VOTER_ID = "voter_id"


class KycStatus(StrEnum):
    IN_REVIEW = "in_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"


class RejectReason(StrEnum):
    BLURRY = "blurry"
    MISMATCH_FACE = "mismatch_face"
    MISMATCH_NAME = "mismatch_name"
    EXPIRED_ID = "expired_id"
    TAMPERED = "tampered"
    OTHER = "other"


class PoliceCheckStatus(StrEnum):
    REQUESTED = "requested"
    IN_REVIEW = "in_review"
    CLEARED = "cleared"
    REJECTED = "rejected"
    EXPIRED = "expired"


@dataclass
class KycSubmission:
    """Aggregate root for KYC verification. Stores only id_last4 & media refs (UIDAI rule)."""

    id: uuid.UUID
    user_id: uuid.UUID
    id_type: IdType
    id_last4: str
    front_media_id: uuid.UUID
    selfie_media_id: uuid.UUID
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None
    status: KycStatus = KycStatus.IN_REVIEW
    reviewer_id: uuid.UUID | None = None
    reject_reason: RejectReason | None = None
    reviewer_note: str | None = None
    submitted_at: datetime | None = None
    decided_at: datetime | None = None
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        if not _LAST4_RE.match(self.id_last4):
            raise DomainError("id_last4 must be 4 uppercase alphanumeric characters")

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    def media_ids(self) -> str:
        ids = (
            self.front_media_id,
            self.back_media_id,
            self.selfie_media_id,
            self.business_proof_media_id,
        )
        return ",".join(str(i) for i in ids if i is not None)

    def approve(self, reviewer_id: uuid.UUID, now: datetime) -> None:
        if self.status is not KycStatus.IN_REVIEW:
            raise Conflict("kyc submission already decided")
        self.status = KycStatus.APPROVED
        self.reviewer_id = reviewer_id
        self.decided_at = now
        self._events.append(
            DomainEvent(
                "KycDecided",
                self.id,
                {
                    "submission_id": str(self.id),
                    "user_id": str(self.user_id),
                    "outcome": "approved",
                    "media_ids": self.media_ids(),  # starts Media's 30-day KYC retention
                    "reason_code": None,
                },
            )
        )

    def reject(
        self, reviewer_id: uuid.UUID, reason: RejectReason, now: datetime, note: str | None = None
    ) -> None:
        if self.status is not KycStatus.IN_REVIEW:
            raise Conflict("kyc submission already decided")
        self.status = KycStatus.REJECTED
        self.reviewer_id = reviewer_id
        self.reject_reason = reason
        self.reviewer_note = note
        self.decided_at = now
        self._events.append(
            DomainEvent(
                "KycDecided",
                self.id,
                {
                    "submission_id": str(self.id),
                    "user_id": str(self.user_id),
                    "outcome": "rejected",
                    "media_ids": self.media_ids(),  # starts Media's 30-day KYC retention
                    "reason_code": reason.value,
                },
            )
        )


@dataclass
class PoliceCheck:
    id: uuid.UUID
    user_id: uuid.UUID
    status: PoliceCheckStatus = PoliceCheckStatus.REQUESTED
    certificate_media_id: uuid.UUID | None = None
    valid_until: date | None = None
    reviewer_id: uuid.UUID | None = None
    reviewer_note: str | None = None
    requested_at: datetime | None = None
    decided_at: datetime | None = None
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    @property
    def is_open(self) -> bool:
        return self.status in {PoliceCheckStatus.REQUESTED, PoliceCheckStatus.IN_REVIEW}

    def reject(self, reviewer_id: uuid.UUID, now: datetime, note: str | None = None) -> None:
        if not self.is_open:
            raise Conflict("police check already decided")
        self.status = PoliceCheckStatus.REJECTED
        self.reviewer_id = reviewer_id
        self.reviewer_note = note
        self.decided_at = now
        self._events.append(
            DomainEvent(
                "PoliceCheckDecided",
                self.id,
                {
                    "check_id": str(self.id),
                    "user_id": str(self.user_id),
                    "outcome": "rejected",
                    "valid_until": None,
                },
            )
        )

    def clear(self, reviewer_id: uuid.UUID, valid_until: date, now: datetime) -> None:
        if not self.is_open:
            raise Conflict("police check already decided")
        if valid_until <= now.date():
            raise DomainError("valid_until must be in the future")
        self.status = PoliceCheckStatus.CLEARED
        self.reviewer_id = reviewer_id
        self.valid_until = valid_until
        self.decided_at = now
        self._events.append(
            DomainEvent(
                "PoliceCheckDecided",
                self.id,
                {
                    "check_id": str(self.id),
                    "user_id": str(self.user_id),
                    "outcome": "cleared",
                    "valid_until": valid_until.isoformat(),
                },
            )
        )

    def expire(self, today: date, *, still_cleared_elsewhere: bool) -> None:
        """A clearance is valid THROUGH ``valid_until``; the day after, it stops counting.
        The badge event is raised only if the user has no newer valid clearance (a renewal),
        so expiring an old certificate never downgrades a renewed one."""
        if self.status is not PoliceCheckStatus.CLEARED:
            raise Conflict("only a cleared check can expire")
        if self.valid_until is None or today <= self.valid_until:
            raise DomainError("this clearance is still valid")
        self.status = PoliceCheckStatus.EXPIRED
        if not still_cleared_elsewhere:
            self._events.append(
                DomainEvent(
                    "PoliceCheckDecided",
                    self.id,
                    {
                        "check_id": str(self.id),
                        "user_id": str(self.user_id),
                        "outcome": "expired",
                        "valid_until": self.valid_until.isoformat(),
                    },
                )
            )
