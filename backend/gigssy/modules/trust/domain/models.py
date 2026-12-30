"""Trust bounded context: KYC submission & police check aggregates (no full Aadhaar stored).

Two ways to verify (K1, 18 Dec 2026):

* ``manual``: the person uploads ID photos + a selfie, a reviewer decides.
* ``hosted``: the person takes a selfie, then shares a DigiLocker document on the KYC
  provider's page. Three checks: the document, selfie liveness, and the selfie against the
  document's photo. ``decide_hosted`` refuses clear failures and sends the rest to the same
  reviewer queue; ``approval_blockers`` stops anyone approving without all three.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent

_LAST4_RE = re.compile(r"^[0-9A-Z]{4}$")
VERIFIED_NAME_MAX = 120


KYC_CONSENT_PURPOSE = "kyc_processing"

# Face match score (0-100, the provider's score scaled by the adapter).
FACE_MATCH_AUTO_APPROVE = Decimal(80)  # at or above: a match
FACE_MATCH_AUTO_REJECT = Decimal(50)  # below: clearly someone else; in between: a person looks


class KycConsentRequired(DomainError):
    """DPDP: no KYC processing without the person's active, purpose-bound consent."""

    code = "KYC_CONSENT_REQUIRED"
    http_status = 422


class KycMediaInvalid(DomainError):
    """A referenced photo is missing, belongs to someone else, or is in the wrong slot."""

    code = "KYC_MEDIA_INVALID"
    http_status = 422


class KycAlreadyVerified(DomainError):
    code = "KYC_ALREADY_VERIFIED"
    http_status = 409


class KycEvidenceMissing(DomainError):
    """A reviewer tried to approve a hosted check that does not prove who the person is."""

    code = "KYC_EVIDENCE_MISSING"
    http_status = 409


class KycDuplicateIdentity(DomainError):
    """The same identity document already verifies another account."""

    code = "KYC_DUPLICATE_IDENTITY"
    http_status = 409


class VerificationUnavailable(DomainError):
    """The KYC provider is not set up here, or did not answer. Photo KYC still works."""

    code = "VERIFICATION_UNAVAILABLE"
    http_status = 503


class ProviderReportNotFinal(DomainError):
    """K4: a signed provider report that decides nothing yet (e.g. DigiLocker still PENDING).
    The webhook answers 200 and changes nothing; a later report or the status check decides."""

    code = "PROVIDER_REPORT_NOT_FINAL"
    http_status = 200


class InvalidProviderSignature(DomainError):
    code = "INVALID_SIGNATURE"
    http_status = 400


class IdType(StrEnum):
    AADHAAR = "aadhaar"
    PAN = "pan"
    DRIVING_LICENCE = "driving_licence"
    VOTER_ID = "voter_id"


class KycStatus(StrEnum):
    PENDING = "pending"  # hosted only: the person is still on the provider's page
    IN_REVIEW = "in_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"


class EndReason(StrEnum):
    """Why a provider check ended with nothing checked (``superseded``)."""

    CANCELLED = "cancelled"  # the person said no on the provider's page
    EXPIRED = "expired"  # the provider's link ran out
    ABANDONED = "abandoned"  # nobody finished it within a day
    REPLACED = "replaced"  # a newer check took its place: nothing to tell the person


class KycMethod(StrEnum):
    MANUAL = "manual"
    HOSTED = "hosted"


class RejectReason(StrEnum):
    BLURRY = "blurry"
    MISMATCH_FACE = "mismatch_face"
    MISMATCH_NAME = "mismatch_name"
    EXPIRED_ID = "expired_id"
    TAMPERED = "tampered"
    OTHER = "other"
    LIVENESS_FAILED = "liveness_failed"
    DOCUMENT_NOT_VERIFIED = "document_not_verified"
    UNDER_AGE = "under_age"


class CheckType(StrEnum):
    DIGILOCKER = "digilocker"
    LIVENESS = "liveness"
    FACE_MATCH = "face_match"


class CheckStatus(StrEnum):
    PASSED = "passed"
    FAILED = "failed"
    ERROR = "error"  # the provider could not run it: a person decides


class PoliceCheckStatus(StrEnum):
    REQUESTED = "requested"
    IN_REVIEW = "in_review"
    CLEARED = "cleared"
    REJECTED = "rejected"
    EXPIRED = "expired"


@dataclass(frozen=True)
class VerificationCheck:
    """One provider check. Only the outcome: never the document, the selfie or raw JSON."""

    check_type: CheckType
    status: CheckStatus
    score: Decimal | None = None  # 0-100
    result_code: str | None = None  # the provider's code, e.g. "FACE_MISMATCH"

    def __post_init__(self) -> None:
        if self.score is not None and not Decimal(0) <= self.score <= Decimal(100):
            raise DomainError("check score must be between 0 and 100")
        if self.result_code is not None and len(self.result_code) > 64:
            raise DomainError("result_code is at most 64 characters")


@dataclass(frozen=True)
class HostedResult:
    """What a provider reports when the person finishes (or gives up on) its page."""

    provider_ref: str
    finished: bool  # False: the person left / the link expired, nothing was checked
    checks: tuple[VerificationCheck, ...] = ()
    ended: EndReason = EndReason.CANCELLED  # read only when ``finished`` is False
    id_type: IdType | None = None
    id_last4: str | None = None  # masked document number from the provider, last 4 only
    # What the document says, for the reviewer. Kept out of repr, so it can't reach a log.
    verified_name: str | None = field(default=None, repr=False)
    adult: bool | None = None  # 18 or older; None: the provider gave no usable date of birth
    identity_hash: str | None = field(default=None, repr=False)  # keyed hash, see the adapter
    photo: bytes | None = field(default=None, repr=False)  # the document's photo
    staff_only: bool = False  # True: a machine may refuse this, only a person may approve it


def names_match(profile: str, document: str) -> bool:
    """Is the profile name the document's name? Order, case, dots and initials don't matter
    ("T. Santhosh Kumar" = "Santhosh Kumar T"). A hint for the reviewer, never a decision."""
    mine, theirs = (re.sub(r"[^\w\s]", " ", n.casefold()).split() for n in (profile, document))
    full = [w for w in mine if len(w) > 1]
    initials = [w for w in mine if len(w) == 1]
    return (
        bool(full)
        and all(w in theirs for w in full)
        and all(any(t.startswith(i) for t in theirs) for i in initials)
    )


@dataclass(frozen=True)
class HostedDecision:
    status: KycStatus  # APPROVED, REJECTED or IN_REVIEW
    reason: RejectReason | None = None


def decide_hosted(result: HostedResult) -> HostedDecision:
    """The rule (pure, no provider in sight): verified only when the DigiLocker document,
    liveness and face match all pass and the face score is at least 80. A clear failure is
    refused with a reason the app can show ("try again"). Anything unclear, missing or
    errored goes to a reviewer; nothing ambiguous is decided by a machine."""
    by_type = {c.check_type: c for c in result.checks}
    doc = by_type.get(CheckType.DIGILOCKER)
    live = by_type.get(CheckType.LIVENESS)
    face = by_type.get(CheckType.FACE_MATCH)
    if doc is not None and doc.status is CheckStatus.FAILED:
        return HostedDecision(KycStatus.REJECTED, RejectReason.DOCUMENT_NOT_VERIFIED)
    if result.adult is False:
        return HostedDecision(KycStatus.REJECTED, RejectReason.UNDER_AGE)
    if live is not None and live.status is CheckStatus.FAILED:
        return HostedDecision(KycStatus.REJECTED, RejectReason.LIVENESS_FAILED)
    if face is not None and face.score is not None and face.score < FACE_MATCH_AUTO_REJECT:
        return HostedDecision(KycStatus.REJECTED, RejectReason.MISMATCH_FACE)
    all_passed = all(c is not None and c.status is CheckStatus.PASSED for c in (doc, live, face))
    if (
        all_passed
        and face is not None
        and face.score is not None
        and face.score >= FACE_MATCH_AUTO_APPROVE
        and result.id_type is not None
        and result.adult is True
        and not result.staff_only
    ):
        return HostedDecision(KycStatus.APPROVED)
    return HostedDecision(KycStatus.IN_REVIEW)


@dataclass
class KycSubmission:
    """Aggregate root for KYC verification. Stores only id_last4 & media refs (UIDAI rule)."""

    id: uuid.UUID
    user_id: uuid.UUID
    id_type: IdType | None  # hosted: known once the provider reports the document
    id_last4: str | None
    front_media_id: uuid.UUID | None
    selfie_media_id: uuid.UUID | None
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None
    status: KycStatus = KycStatus.IN_REVIEW
    reviewer_id: uuid.UUID | None = None
    reject_reason: RejectReason | None = None
    reviewer_note: str | None = None
    submitted_at: datetime | None = None
    decided_at: datetime | None = None
    method: KycMethod = KycMethod.MANUAL
    provider: str | None = None
    provider_ref: str | None = None
    decided_by: str | None = None  # 'staff' | 'auto'
    checks: list[VerificationCheck] = field(default_factory=list)
    # Hosted only: what the document said (the name goes again when the check is refused).
    verified_name: str | None = field(default=None, repr=False)
    adult: bool | None = None
    identity_hash: str | None = field(default=None, repr=False)
    end_reason: EndReason | None = None  # only with status ``superseded``
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        if self.id_last4 is not None and not _LAST4_RE.match(self.id_last4):
            raise DomainError("id_last4 must be 4 uppercase alphanumeric characters")
        if self.method is KycMethod.MANUAL and (
            self.id_type is None
            or self.id_last4 is None
            or self.front_media_id is None
            or self.selfie_media_id is None
        ):
            raise DomainError("photo KYC needs the ID type, last 4, ID front and a selfie")
        if self.method is KycMethod.HOSTED and not (self.provider and self.provider_ref):
            raise DomainError("hosted KYC needs the provider and its reference")

    @classmethod
    def start_hosted(
        cls,
        id: uuid.UUID,
        user_id: uuid.UUID,
        provider: str,
        provider_ref: str,
        now: datetime,
        selfie_media_id: uuid.UUID,
    ) -> KycSubmission:
        return cls(
            id=id,
            user_id=user_id,
            id_type=None,
            id_last4=None,
            front_media_id=None,  # the document's photo, once the provider sends it
            selfie_media_id=selfie_media_id,
            status=KycStatus.PENDING,
            submitted_at=now,
            method=KycMethod.HOSTED,
            provider=provider,
            provider_ref=provider_ref,
        )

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

    def _decided_event(self, outcome: str) -> DomainEvent:
        return DomainEvent(
            "KycDecided",
            self.id,
            {
                "submission_id": str(self.id),
                "user_id": str(self.user_id),
                "outcome": outcome,
                "media_ids": self.media_ids(),  # starts Media's 30-day KYC retention
                "reason_code": self.reject_reason.value if self.reject_reason else None,
                "decided_by": self.decided_by,
            },
        )

    def approval_blockers(self) -> list[str]:
        """Why a hosted check can't be approved, by anyone: ``digilocker``, ``liveness``,
        ``face_match`` (missing, failed or errored) and ``age`` (not known to be 18). Photo
        KYC has none: there the reviewer compares the pictures."""
        if self.method is not KycMethod.HOSTED:
            return []
        by_type = {c.check_type: c for c in self.checks}
        missing = [
            t.value
            for t in CheckType
            if (c := by_type.get(t)) is None or c.status is not CheckStatus.PASSED
        ]
        face = by_type.get(CheckType.FACE_MATCH)
        if "face_match" not in missing and (
            face is None or face.score is None or face.score < FACE_MATCH_AUTO_REJECT
        ):
            missing.append("face_match")
        if self.adult is not True:
            missing.append("age")
        return missing

    def approve(self, reviewer_id: uuid.UUID, now: datetime) -> None:
        if self.status is not KycStatus.IN_REVIEW:
            raise Conflict("kyc submission already decided")
        if blockers := self.approval_blockers():
            raise KycEvidenceMissing(f"not proven: {', '.join(blockers)}; ask for ID photos")
        if self.id_type is None:
            raise DomainError("the provider did not say which document was checked")
        self.status = KycStatus.APPROVED
        self.reviewer_id = reviewer_id
        self.decided_at = now
        self.decided_by = "staff"
        self._events.append(self._decided_event("approved"))

    def reject(
        self, reviewer_id: uuid.UUID, reason: RejectReason, now: datetime, note: str | None = None
    ) -> None:
        if self.status is not KycStatus.IN_REVIEW:
            raise Conflict("kyc submission already decided")
        self._refuse(reviewer_id, reason, now, note)

    def revoke(
        self, reviewer_id: uuid.UUID, reason: RejectReason, now: datetime, note: str
    ) -> None:
        """Take a verification back (approved by mistake, or fraud found later). Same event as
        a rejection, so the badge goes and the person can verify again."""
        if self.status is not KycStatus.APPROVED:
            raise Conflict("only an approved verification can be removed")
        self._refuse(reviewer_id, reason, now, note)

    def _refuse(
        self, reviewer_id: uuid.UUID, reason: RejectReason, now: datetime, note: str | None
    ) -> None:
        self.status = KycStatus.REJECTED
        self.verified_name = None
        self.reviewer_id = reviewer_id
        self.reject_reason = reason
        self.reviewer_note = note
        self.decided_at = now
        self.decided_by = "staff"
        self._events.append(self._decided_event("rejected"))

    def supersede(self, reason: EndReason) -> None:
        """Close an unfinished provider session. Nothing was checked: they can start again."""
        if self.status is not KycStatus.PENDING:
            raise Conflict("only an unfinished verification can be replaced")
        self.status = KycStatus.SUPERSEDED
        self.end_reason = reason

    def record_hosted_result(self, result: HostedResult, now: datetime) -> bool:
        """Apply the provider's report once. Returns False for a repeat delivery (already
        decided or replaced): the webhook answers 200 and changes nothing."""
        if self.method is not KycMethod.HOSTED or result.provider_ref != self.provider_ref:
            raise DomainError("this report is for another verification")
        if self.status is not KycStatus.PENDING:
            return False
        if not result.finished:
            self.supersede(result.ended)  # can start again; no badge change, no message
            return True
        self.checks = list(result.checks)
        self.id_type = result.id_type
        self.id_last4 = result.id_last4
        if self.id_last4 is not None and not _LAST4_RE.match(self.id_last4):
            self.id_last4 = None  # a malformed mask is dropped, never guessed
        self.adult = result.adult
        self.identity_hash = result.identity_hash
        decision = decide_hosted(result)
        if decision.status is not KycStatus.REJECTED and result.verified_name:
            self.verified_name = result.verified_name[:VERIFIED_NAME_MAX]
        if decision.status is KycStatus.IN_REVIEW:
            self.status = KycStatus.IN_REVIEW
            self._events.append(
                DomainEvent(
                    "KycSubmitted",
                    self.id,
                    {
                        "submission_id": str(self.id),
                        "user_id": str(self.user_id),
                        "id_type": self.id_type.value if self.id_type else None,
                    },
                )
            )
            return True
        self.status = decision.status
        self.reject_reason = decision.reason
        self.decided_at = now
        self.decided_by = "auto"
        outcome = "approved" if decision.status is KycStatus.APPROVED else "rejected"
        self._events.append(self._decided_event(outcome))
        return True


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
