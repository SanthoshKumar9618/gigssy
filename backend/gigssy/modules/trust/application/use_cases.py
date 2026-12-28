"""Trust use cases and ports (doc 3: KYC and police verification, manual review in v1)."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol

from gigssy.modules.trust.domain.models import (
    KYC_CONSENT_PURPOSE,
    HostedResult,
    IdType,
    KycAlreadyVerified,
    KycConsentRequired,
    KycMediaInvalid,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
    ProviderReportNotFinal,
    RejectReason,
    VerificationUnavailable,
)
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import Clock, Conflict, DomainError, DomainEvent, NotFound, new_id
from gigssy.shared.outbox import EventOutbox


# ---------------------------------------------------------------- ports
class KycRepository(Protocol):
    def get_for_update(self, submission_id: uuid.UUID) -> KycSubmission: ...
    def open_for_user(self, user_id: uuid.UUID) -> KycSubmission | None: ...
    def latest_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        """Newest row that is not ``superseded`` (an abandoned provider link never shows)."""
        ...

    def pending_for_user(self, user_id: uuid.UUID) -> KycSubmission | None: ...
    def by_provider_ref(self, provider: str, provider_ref: str) -> KycSubmission:
        """Locks the row (FOR UPDATE): two webhook deliveries at once apply only once."""
        ...

    def review_queue(self, limit: int) -> list[KycSubmission]: ...
    def decided(self, status: KycStatus, limit: int, offset: int) -> list[KycSubmission]:
        """Approved or rejected ones, newest decision first."""
        ...

    def save(self, sub: KycSubmission) -> None: ...


@dataclass(frozen=True)
class HostedSession:
    provider_ref: str
    url: str  # the provider's page; a path ("/v1/...") means "on this API" (the mock)


class KycProvider(Protocol):
    """One adapter per hosted KYC provider (mock now, Cashfree in K4).

    The provider holds the document and the selfie; Gigssy only ever gets the outcome.
    """

    @property
    def name(self) -> str: ...

    def create_session(
        self, submission_id: uuid.UUID, user_id: uuid.UUID, return_url: str
    ) -> HostedSession:
        """Raises ``VerificationUnavailable`` if the provider can't be reached."""
        ...

    def parse_webhook(self, body: bytes, headers: Mapping[str, str]) -> HostedResult:
        """Checks the signature FIRST (``InvalidProviderSignature``), then parses."""
        ...

    def fetch_result(self, provider_ref: str) -> HostedResult:
        """K4: ask the provider for the result directly (no webhook needed). Raises
        ``ProviderReportNotFinal`` while it isn't decided, ``VerificationUnavailable`` on errors."""
        ...


class PoliceCheckRepository(Protocol):
    def get(self, check_id: uuid.UUID) -> PoliceCheck: ...
    def latest_for_user(self, user_id: uuid.UUID) -> PoliceCheck | None: ...
    def save(self, check: PoliceCheck) -> None: ...
    def review_queue(self, limit: int) -> list[PoliceCheck]: ...
    def decided(self, status: PoliceCheckStatus, limit: int, offset: int) -> list[PoliceCheck]: ...
    def due_for_expiry(self, today: date, limit: int) -> list[PoliceCheck]: ...
    def has_other_valid(self, user_id: uuid.UUID, exclude: uuid.UUID, today: date) -> bool: ...


class TrustUnitOfWork(Protocol):
    @property
    def kyc(self) -> KycRepository: ...
    @property
    def police(self) -> PoliceCheckRepository: ...
    @property
    def outbox(self) -> EventOutbox: ...
    @property
    def audit(self) -> AuditWriter: ...

    def __enter__(self) -> TrustUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


class MediaFacts(Protocol):
    """Structural view of Media's public ``MediaFactsDTO`` (Trust never imports Media)."""

    @property
    def owner_id(self) -> uuid.UUID: ...
    @property
    def purpose(self) -> str: ...
    @property
    def status(self) -> str: ...


class MediaLookup(Protocol):
    """Customer-supplier (doc 6): Trust says what it needs; Media's gateway provides it."""

    def describe(self, media_id: uuid.UUID) -> MediaFacts | None: ...


# Customer-supplier again: Trust asks "has this person an active consent for this purpose?";
# Identity, which owns identity.consents, answers (wired in gigssy/composition.py).
ConsentLookup = Callable[[uuid.UUID, str], bool]


def _require_media(
    media: MediaLookup, media_id: uuid.UUID, owner_id: uuid.UUID, purpose: str, slot: str
) -> None:
    """Doc 3, KYC step 3: the file must exist, belong to the caller and match its slot."""
    facts = media.describe(media_id)
    if facts is None or facts.owner_id != owner_id:
        raise KycMediaInvalid(f"{slot}: file not found")  # same message: don't leak others' ids
    if facts.purpose != purpose:
        raise KycMediaInvalid(f"{slot}: expected a {purpose} upload, got {facts.purpose}")
    if facts.status in {"rejected", "deleted"}:
        raise KycMediaInvalid(f"{slot}: file is {facts.status}; upload it again")


# ---------------------------------------------------------------- commands
@dataclass(frozen=True)
class SubmitKycCmd:
    user_id: uuid.UUID
    id_type: IdType
    id_last4: str
    front_media_id: uuid.UUID
    selfie_media_id: uuid.UUID
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None


@dataclass(frozen=True)
class DecideKycCmd:
    submission_id: uuid.UUID
    reviewer_id: uuid.UUID
    approve: bool
    reject_reason: RejectReason | None = None
    note: str | None = None
    reviewer_ip: str | None = None


@dataclass(frozen=True)
class DecidePoliceCheckCmd:
    check_id: uuid.UUID
    reviewer_id: uuid.UUID
    clear: bool
    valid_until: date | None = None
    note: str | None = None
    reviewer_ip: str | None = None


# ---------------------------------------------------------------- use cases
@dataclass
class SubmitKyc:
    uow: TrustUnitOfWork
    clock: Clock
    media: MediaLookup
    has_consent: ConsentLookup

    def __call__(self, cmd: SubmitKycCmd) -> KycSubmission:
        if not self.has_consent(cmd.user_id, KYC_CONSENT_PURPOSE):
            raise KycConsentRequired("agree to the KYC consent before submitting your ID")
        _require_media(self.media, cmd.front_media_id, cmd.user_id, "kyc_id_front", "front")
        _require_media(self.media, cmd.selfie_media_id, cmd.user_id, "kyc_selfie", "selfie")
        if cmd.back_media_id is not None:
            _require_media(self.media, cmd.back_media_id, cmd.user_id, "kyc_id_back", "back")
        if cmd.business_proof_media_id is not None:
            _require_media(
                self.media, cmd.business_proof_media_id, cmd.user_id, "business_proof", "business"
            )
        with self.uow:
            if self.uow.kyc.open_for_user(cmd.user_id) is not None:
                raise Conflict("kyc already in review")
            pending = self.uow.kyc.pending_for_user(cmd.user_id)
            if pending is not None:  # gave up on the provider's page, sends photos instead
                pending.supersede()
                self.uow.kyc.save(pending)
            sub = KycSubmission(
                id=new_id(),
                user_id=cmd.user_id,
                id_type=cmd.id_type,
                id_last4=cmd.id_last4,
                front_media_id=cmd.front_media_id,
                selfie_media_id=cmd.selfie_media_id,
                back_media_id=cmd.back_media_id,
                business_proof_media_id=cmd.business_proof_media_id,
                submitted_at=self.clock.now(),
            )
            self.uow.kyc.save(sub)
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "KycSubmitted",
                        sub.id,
                        {
                            "submission_id": str(sub.id),
                            "user_id": str(sub.user_id),
                            "id_type": cmd.id_type.value,
                        },
                    )
                ]
            )
            self.uow.commit()
            return sub


@dataclass(frozen=True)
class HostedStart:
    submission: KycSubmission
    url: str


@dataclass
class StartHostedKyc:
    """ "Verify with DigiLocker": a provider session tied to the signed-in person.

    An earlier unfinished session is replaced (its link stops counting). The provider is
    called OUTSIDE the database transaction, so a slow provider never holds a connection.
    """

    uow: TrustUnitOfWork
    clock: Clock
    provider: KycProvider | None
    has_consent: ConsentLookup
    return_url: str

    def _refuse_if_done(self, user_id: uuid.UUID) -> None:
        latest = self.uow.kyc.latest_for_user(user_id)
        if latest is not None and latest.status is KycStatus.APPROVED:
            raise KycAlreadyVerified("you are already verified")
        if self.uow.kyc.open_for_user(user_id) is not None:
            raise Conflict("kyc already in review")

    def __call__(self, user_id: uuid.UUID) -> HostedStart:
        if self.provider is None:
            raise VerificationUnavailable(
                "DigiLocker verification is not set up yet; verify with ID photos instead"
            )
        if not self.has_consent(user_id, KYC_CONSENT_PURPOSE):
            raise KycConsentRequired("agree to the KYC consent before verifying your ID")
        with self.uow:
            self._refuse_if_done(user_id)
        submission_id = new_id()
        session = self.provider.create_session(submission_id, user_id, self.return_url)
        with self.uow:
            self._refuse_if_done(user_id)  # again: a photo KYC may have arrived meanwhile
            old = self.uow.kyc.pending_for_user(user_id)
            if old is not None:
                old.supersede()
                self.uow.kyc.save(old)
            sub = KycSubmission.start_hosted(
                submission_id, user_id, self.provider.name, session.provider_ref, self.clock.now()
            )
            self.uow.kyc.save(sub)
            self.uow.commit()
        return HostedStart(sub, session.url)


@dataclass
class HandleKycWebhook:
    """The provider's signed report. Signature first; unknown or repeated reports answer
    200 and change nothing, so the provider stops retrying. Returns what happened."""

    uow: TrustUnitOfWork
    clock: Clock
    provider: KycProvider | None

    def __call__(self, provider_name: str, body: bytes, headers: Mapping[str, str]) -> str:
        if self.provider is None or provider_name != self.provider.name:
            raise NotFound("kyc provider")
        try:
            result = self.provider.parse_webhook(body, headers)
        except ProviderReportNotFinal:
            return "ignored"
        return _record_hosted(self.uow, self.clock, self.provider.name, result)


def _record_hosted(uow: TrustUnitOfWork, clock: Clock, provider: str, result: HostedResult) -> str:
    """Apply one provider result (webhook or status check) under a row lock, once."""
    with uow:
        try:
            sub = uow.kyc.by_provider_ref(provider, result.provider_ref)
        except NotFound:
            return "unknown"
        if not sub.record_hosted_result(result, clock.now()):
            return "duplicate"
        uow.kyc.save(sub)
        uow.outbox.add(sub.pull_events())
        if sub.decided_by == "auto":
            verb = "approve" if sub.status is KycStatus.APPROVED else "reject"
            uow.audit.append(
                AuditEntry(
                    actor_id=None,
                    actor_kind="system",
                    action=f"kyc.auto_{verb}",
                    entity_type="kyc_submission",
                    entity_id=sub.id,
                    data={
                        "provider": sub.provider,
                        "reason": sub.reject_reason.value if sub.reject_reason else None,
                    },
                )
            )
        uow.commit()
        return sub.status.value


@dataclass
class RefreshHostedKyc:
    """K4: while the person's hosted check is pending, ask the provider for the result.
    The app already polls GET /v1/kyc/status with backoff, so a missing or late webhook
    never leaves anyone stuck on "Finishing verification…". The provider is called
    OUTSIDE the transaction; any provider trouble just leaves the row as it is."""

    uow: TrustUnitOfWork
    clock: Clock
    provider: KycProvider | None

    def __call__(self, user_id: uuid.UUID) -> None:
        if self.provider is None:
            return
        with self.uow:
            pending = self.uow.kyc.pending_for_user(user_id)
        if pending is None or pending.provider != self.provider.name or not pending.provider_ref:
            return
        try:
            result = self.provider.fetch_result(pending.provider_ref)
        except (ProviderReportNotFinal, VerificationUnavailable):
            return
        _record_hosted(self.uow, self.clock, self.provider.name, result)


@dataclass
class DecideKyc:
    uow: TrustUnitOfWork
    clock: Clock

    def __call__(self, cmd: DecideKycCmd) -> KycSubmission:
        if not cmd.approve and cmd.reject_reason is None:
            raise DomainError("a rejection needs a reason code (doc 6 invariant)")
        with self.uow:
            sub = self.uow.kyc.get_for_update(cmd.submission_id)  # row lock: one decision only
            if sub.user_id == cmd.reviewer_id:
                raise Conflict("reviewers cannot decide their own KYC")
            if cmd.approve:
                sub.approve(cmd.reviewer_id, self.clock.now())
            else:
                assert cmd.reject_reason is not None
                sub.reject(cmd.reviewer_id, cmd.reject_reason, self.clock.now(), cmd.note)
            self.uow.kyc.save(sub)
            self.uow.outbox.add(sub.pull_events())
            self.uow.audit.append(
                AuditEntry(
                    actor_id=cmd.reviewer_id,
                    actor_kind="staff",
                    action="kyc.approve" if cmd.approve else "kyc.reject",
                    entity_type="kyc_submission",
                    entity_id=sub.id,
                    data={"reason": sub.reject_reason.value if sub.reject_reason else None},
                    ip=cmd.reviewer_ip,
                )
            )
            self.uow.commit()
            return sub


@dataclass
class ViewKycSubmission:
    """Reviewer opens one submission. Every view of ID images is audited as ``pii.view``."""

    uow: TrustUnitOfWork

    def __call__(
        self, submission_id: uuid.UUID, reviewer_id: uuid.UUID, reviewer_ip: str | None
    ) -> KycSubmission:
        with self.uow:
            sub = self.uow.kyc.get_for_update(submission_id)
            self.uow.audit.append(
                AuditEntry(
                    actor_id=reviewer_id,
                    actor_kind="staff",
                    action="pii.view",
                    entity_type="kyc_submission",
                    entity_id=sub.id,
                    data={"user_id": str(sub.user_id)},
                    ip=reviewer_ip,
                )
            )
            self.uow.commit()
            return sub


@dataclass
class KycReviewQueue:
    uow: TrustUnitOfWork

    def __call__(self, limit: int = 50) -> list[KycSubmission]:
        with self.uow:
            return self.uow.kyc.review_queue(limit)  # oldest first (doc 3)


@dataclass
class KycDecided:
    """The console's Approved and Rejected lists. No images, so no ``pii.view`` row."""

    uow: TrustUnitOfWork

    def __call__(self, status: KycStatus, limit: int, offset: int = 0) -> list[KycSubmission]:
        with self.uow:
            return self.uow.kyc.decided(status, limit, offset)


@dataclass
class GetMyKyc:
    uow: TrustUnitOfWork

    def __call__(self, user_id: uuid.UUID) -> KycSubmission | None:
        with self.uow:
            return self.uow.kyc.latest_for_user(user_id)


@dataclass
class RequestPoliceCheck:
    uow: TrustUnitOfWork
    clock: Clock
    media: MediaLookup

    def __call__(
        self, user_id: uuid.UUID, certificate_media_id: uuid.UUID | None = None
    ) -> PoliceCheck:
        if certificate_media_id is not None:
            _require_media(
                self.media, certificate_media_id, user_id, "police_certificate", "certificate"
            )
        with self.uow:
            existing = self.uow.police.latest_for_user(user_id)
            if existing and existing.is_open:
                raise Conflict("police check already open")
            check = PoliceCheck(
                id=new_id(),
                user_id=user_id,
                certificate_media_id=certificate_media_id,
                requested_at=self.clock.now(),
            )
            self.uow.police.save(check)
            self.uow.commit()
            return check


@dataclass
class DecidePoliceCheck:
    uow: TrustUnitOfWork
    clock: Clock

    def __call__(self, cmd: DecidePoliceCheckCmd) -> PoliceCheck:
        with self.uow:
            check = self.uow.police.get(cmd.check_id)
            if check.user_id == cmd.reviewer_id:
                raise Conflict("reviewers cannot decide their own police check")
            if cmd.clear:
                if cmd.valid_until is None:
                    raise DomainError("clearing needs valid_until (doc 4 check constraint)")
                check.clear(cmd.reviewer_id, cmd.valid_until, self.clock.now())
            else:
                check.reject(cmd.reviewer_id, self.clock.now(), cmd.note)
            self.uow.police.save(check)
            self.uow.outbox.add(check.pull_events())
            self.uow.audit.append(
                AuditEntry(
                    actor_id=cmd.reviewer_id,
                    actor_kind="staff",
                    action="police.clear" if cmd.clear else "police.reject",
                    entity_type="police_check",
                    entity_id=check.id,
                    data={
                        "valid_until": cmd.valid_until.isoformat() if cmd.valid_until else None,
                        "note": cmd.note,
                    },
                    ip=cmd.reviewer_ip,
                )
            )
            self.uow.commit()
            return check


@dataclass
class GetMyPoliceCheck:
    uow: TrustUnitOfWork

    def __call__(self, user_id: uuid.UUID) -> PoliceCheck | None:
        with self.uow:
            return self.uow.police.latest_for_user(user_id)


@dataclass
class InProcessTrustGateway:
    kyc: KycRepository
    police: PoliceCheckRepository
    clock: Clock

    def kyc_status(self, user_id: uuid.UUID) -> str:
        """'none' if the user never submitted (was wrongly 'in_review' before)."""
        sub = self.kyc.latest_for_user(user_id)
        return sub.status.value if sub else "none"

    def has_police_clearance(self, user_id: uuid.UUID) -> bool:
        chk = self.police.latest_for_user(user_id)
        if not chk or chk.status is not PoliceCheckStatus.CLEARED or chk.valid_until is None:
            return False
        today: date = self.clock.now().date()
        return chk.valid_until >= today


def queue_age_minutes(sub: KycSubmission, now: datetime) -> int:
    """Doc 9 SLO: KYC queue age under 2 h in business hours."""
    if sub.submitted_at is None:
        return 0
    return max(0, int((now - sub.submitted_at).total_seconds() // 60))


# ---------------------------------------------------------------- Phase 4c: police review
@dataclass
class PoliceReviewQueue:
    uow: TrustUnitOfWork

    def __call__(self, limit: int = 50) -> list[PoliceCheck]:
        with self.uow:
            return self.uow.police.review_queue(limit)  # oldest first, like KYC


@dataclass
class PoliceDecided:
    """The console's Approved, Rejected and Expired lists. No certificate, so not audited."""

    uow: TrustUnitOfWork

    def __call__(self, status: PoliceCheckStatus, limit: int, offset: int = 0) -> list[PoliceCheck]:
        with self.uow:
            return self.uow.police.decided(status, limit, offset)


@dataclass
class ViewPoliceCheck:
    """Reviewer opens one check (the certificate shows name, address, record): audited as
    ``pii.view`` in the same transaction, exactly like a KYC submission."""

    uow: TrustUnitOfWork

    def __call__(
        self, check_id: uuid.UUID, reviewer_id: uuid.UUID, reviewer_ip: str | None
    ) -> PoliceCheck:
        with self.uow:
            check = self.uow.police.get(check_id)
            self.uow.audit.append(
                AuditEntry(
                    actor_id=reviewer_id,
                    actor_kind="staff",
                    action="pii.view",
                    entity_type="police_check",
                    entity_id=check.id,
                    data={"user_id": str(check.user_id)},
                    ip=reviewer_ip,
                )
            )
            self.uow.commit()
            return check


@dataclass
class ExpirePoliceClearances:
    """Worker, daily: clearances past ``valid_until`` stop counting (the badge becomes
    'expired', so police-gated categories refuse the person again until they renew)."""

    uow: TrustUnitOfWork
    clock: Clock

    def __call__(self) -> int:
        today = self.clock.now().date()
        with self.uow:
            due = self.uow.police.due_for_expiry(today, 200)
            for check in due:
                renewed = self.uow.police.has_other_valid(check.user_id, check.id, today)
                check.expire(today, still_cleared_elsewhere=renewed)
                self.uow.police.save(check)
                self.uow.outbox.add(check.pull_events())
            self.uow.commit()
            return len(due)
