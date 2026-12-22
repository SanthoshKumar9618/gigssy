"""Jobs application layer: ports, eligibility specifications, feed ranker, use cases."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from gigssy.modules.jobs import ApplicationSummaryDTO, JobSummaryDTO
from gigssy.modules.jobs.domain.models import (
    Application,
    AreaTooExact,
    BoostRequired,
    IllegalTransition,
    Job,
    PayUnit,
    Urgency,
    area_label_too_exact,
)
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.idempotency import InMemoryRequestKeys, RequestKeys, request_hash
from gigssy.shared.kernel import (
    Clock,
    DomainError,
    DomainEvent,
    GeoPoint,
    Money,
    NotFound,
    new_id,
)
from gigssy.shared.observability import get_logger
from gigssy.shared.outbox import EventOutbox, InMemoryOutbox

logger = get_logger(__name__)


# ---------------------------------------------------------------- ports (DIP / ISP)
class JobRepository(Protocol):
    def get_for_update(self, job_id: uuid.UUID) -> Job:
        """SELECT ... FOR UPDATE on the job row (doc 4, locking)."""
        ...

    def job_id_for_application(self, application_id: uuid.UUID) -> uuid.UUID: ...

    def save(self, job: Job) -> None: ...


class UnitOfWork(Protocol):
    @property
    def jobs(self) -> JobRepository: ...
    @property
    def outbox(self) -> EventOutbox: ...
    @property
    def keys(self) -> RequestKeys: ...

    def __enter__(self) -> UnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


@dataclass(frozen=True)
class ApplicantProfile:
    """What Jobs needs from Identity/Trust/Safety: a narrow DTO, not their models."""

    user_id: uuid.UUID
    kyc_verified: bool
    police_cleared: bool
    suspended: bool
    blocked_by_client: bool
    apply_banned: bool = False  # BR-15: 2 no-shows in 30 days -> 7 days without applying
    terms_accepted: bool = True  # Play user-content rule: current Terms + Privacy accepted


class ApplicantDirectory(Protocol):
    def profile_for(self, user_id: uuid.UUID, client_id: uuid.UUID) -> ApplicantProfile: ...


class CategoryRules(Protocol):
    def requires_police_check(self, category: str) -> bool: ...
    def is_active(self, category: str) -> bool: ...


class AddressCipher(Protocol):
    """Encrypts the exact job address at rest (doc 4: jobs.address_enc)."""

    def encrypt(self, plaintext: str) -> bytes: ...
    def decrypt(self, ciphertext: bytes) -> str: ...


# ---------------------------------------------------------------- Specification + Chain
class NotEligible(DomainError):
    http_status = 403


class KycRequired(NotEligible):
    code = "KYC_REQUIRED"


class PoliceCheckRequired(NotEligible):
    code = "POLICE_CHECK_REQUIRED"


class AccountSuspended(NotEligible):
    code = "ACCOUNT_SUSPENDED"


class TermsRequired(NotEligible):
    code = "TERMS_REQUIRED"


class Blocked(NotEligible):
    code = "BLOCKED"


class ApplyBanned(NotEligible):
    code = "APPLY_BANNED"


class EligibilityRule(Protocol):
    def check(self, who: ApplicantProfile, job: Job) -> None:
        """Raise NotEligible if the rule fails."""
        ...


class AcceptedTerms:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if not who.terms_accepted:
            raise TermsRequired("accept the Terms of use and Privacy policy first")


class NotSuspended:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if who.suspended:
            raise AccountSuspended()


class NotApplyBanned:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if who.apply_banned:
            raise ApplyBanned("you can't apply for 7 days after two no-shows (BR-15)")


class KycVerified:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if not who.kyc_verified:
            raise KycRequired()


@dataclass
class PoliceClearedIfRequired:
    rules: CategoryRules

    def check(self, who: ApplicantProfile, job: Job) -> None:
        if self.rules.requires_police_check(job.category) and not who.police_cleared:
            raise PoliceCheckRequired()


class NotBlockedByClient:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if who.blocked_by_client:
            raise Blocked()


def default_apply_rules(rules: CategoryRules) -> list[EligibilityRule]:
    """Order = cheapest and most informative first. Add a rule = add a class (OCP)."""
    return [
        AcceptedTerms(),
        NotSuspended(),
        NotApplyBanned(),
        KycVerified(),
        PoliceClearedIfRequired(rules),
        NotBlockedByClient(),
    ]


# ---------------------------------------------------------------- Strategy: FeedRanker (doc 7)
class FeedRanker(Protocol):
    def sort_key(self, job: Job, distance_km: float) -> tuple[int, float, float]: ...


class UrgentFirstFeedRanker:
    """Ranks URGENT first, then TODAY, then closest distance, then soonest start."""

    _WEIGHT = {Urgency.URGENT: 0, Urgency.TODAY: 1, Urgency.NORMAL: 2}

    def sort_key(self, job: Job, distance_km: float) -> tuple[int, float, float]:
        return (self._WEIGHT[job.urgency], distance_km, job.starts_at.timestamp())


# ---------------------------------------------------------------- use cases (Command)
@dataclass(frozen=True)
class PostJobCmd:
    client_id: uuid.UUID
    category: str
    city_code: str | None  # None = the open city nearest to ``location``
    title: str
    pay: Money
    slots: int
    starts_at: datetime
    ends_at: datetime
    area_label: str
    urgency: Urgency = Urgency.NORMAL
    pay_unit: PayUnit = PayUnit.FIXED
    description: str = "Details shared after you're accepted."
    location: GeoPoint | None = None
    address: str = ""
    pay_note: str | None = None
    # S9: the phone's key for this one "Post" tap; a retry with it gets the same gig back.
    idempotency_key: str | None = None


class CategoryClosed(DomainError):
    """Unknown category, or one an admin turned off: no new gigs in it."""

    code = "CATEGORY_CLOSED"
    http_status = 422


@dataclass
class PostJob:
    uow: UnitOfWork
    directory: ApplicantDirectory
    cipher: AddressCipher | None = None
    categories: CategoryRules | None = None
    nearest_city: Callable[[float, float], str | None] | None = None

    def _city(self, cmd: PostJobCmd) -> str:
        code = cmd.city_code
        if code is None and cmd.location is not None and self.nearest_city is not None:
            code = self.nearest_city(cmd.location.lat, cmd.location.lng)
        if code is None:
            raise DomainError("could not tell which city this gig is in; set its map pin")
        return code

    def __call__(self, cmd: PostJobCmd) -> Job:
        who = self.directory.profile_for(cmd.client_id, cmd.client_id)
        if not who.terms_accepted:
            raise TermsRequired("accept the Terms of use and Privacy policy first")
        if who.suspended:
            raise AccountSuspended()
        if not who.kyc_verified:
            raise KycRequired()
        if self.categories is not None and not self.categories.is_active(cmd.category):
            raise CategoryClosed("this category isn't open for new gigs; pick another one")
        if cmd.urgency is Urgency.URGENT:
            # BR-18: URGENT comes only from a paid boost (POST /boosts), never free on create.
            raise BoostRequired("URGENT requires a paid boost; post as normal or today first")
        if area_label_too_exact(cmd.area_label):
            # BR-06: the area label is public; the address stays encrypted until an unlock.
            raise AreaTooExact("area label looks like an address; give only the area name")
        job = Job(
            id=new_id(),
            client_id=cmd.client_id,
            category=cmd.category,
            pay=cmd.pay,
            slots=cmd.slots,
            starts_at=cmd.starts_at,
            ends_at=cmd.ends_at,
            city_code=self._city(cmd),
            title=cmd.title,
            area_label=cmd.area_label,
            urgency=cmd.urgency,
            pay_unit=cmd.pay_unit,
            description=cmd.description,
            location=cmd.location,
            address_enc=self.cipher.encrypt(cmd.address) if self.cipher and cmd.address else b"",
            pay_note=cmd.pay_note,
        )
        with self.uow:
            if cmd.idempotency_key:
                # A retry waits here for the first request's transaction, then gets its gig:
                # one gig, one JobPosted event, one alert to nearby workers (S9).
                first = self.uow.keys.claim(
                    cmd.client_id, cmd.idempotency_key, request_hash(cmd), {"job_id": str(job.id)}
                )
                if first is not None:
                    return self.uow.jobs.get_for_update(uuid.UUID(str(first["job_id"])))
            self.uow.jobs.save(job)
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "JobPosted",
                        job.id,
                        {
                            "job_id": str(job.id),
                            "client_id": str(job.client_id),
                            "title": job.title,
                            "category": job.category,
                            "city": job.city_code,
                            "area_label": job.area_label,
                            "starts_at": job.starts_at.isoformat(),
                            "urgency": job.urgency.value,
                            # Doc 6: rounded to 3 decimals (~100 m), never the exact pin.
                            "lat": round(job.location.lat, 3) if job.location else None,
                            "lng": round(job.location.lng, 3) if job.location else None,
                        },
                    )
                ]
            )
            self.uow.commit()
            return job


@dataclass(frozen=True)
class ApplyToJobCmd:
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    note: str | None = None


@dataclass
class ApplyToJob:
    uow: UnitOfWork
    directory: ApplicantDirectory
    rules: list[EligibilityRule]

    def __call__(self, cmd: ApplyToJobCmd) -> Application:
        with self.uow:
            job = self.uow.jobs.get_for_update(cmd.job_id)
            who = self.directory.profile_for(cmd.freelancer_id, job.client_id)
            for rule in self.rules:
                rule.check(who, job)
            app = job.add_application(new_id(), cmd.freelancer_id, cmd.note)
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())
            self.uow.commit()
            return app


@dataclass(frozen=True)
class AcceptApplicantCmd:
    job_id: uuid.UUID
    application_id: uuid.UUID
    client_id: uuid.UUID


@dataclass
class AcceptApplicant:
    uow: UnitOfWork
    clock: Clock

    def __call__(self, cmd: AcceptApplicantCmd) -> Application:
        with self.uow:
            job = self.uow.jobs.get_for_update(cmd.job_id)  # row lock
            app = job.accept(cmd.application_id, cmd.client_id, self.clock.now())
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())  # same transaction
            self.uow.commit()
            return app


@dataclass(frozen=True)
class ApplicationCmd:
    """Act on one application. ``job_id`` is looked up from the application."""

    application_id: uuid.UUID
    by_user: uuid.UUID


@dataclass
class _JobCommand:
    """Load the job with a row lock, run one aggregate method, save + outbox, commit."""

    uow: UnitOfWork
    clock: Clock

    def _run(self, job_id: uuid.UUID, action: Callable[[Job], object]) -> Job:
        with self.uow:
            job = self.uow.jobs.get_for_update(job_id)
            action(job)
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())
            self.uow.commit()
            return job

    def _job_of(self, application_id: uuid.UUID) -> uuid.UUID:
        with self.uow:
            return self.uow.jobs.job_id_for_application(application_id)


@dataclass
class AcceptByApplication(_JobCommand):
    """POST /applications/{id}/accept: same rules as AcceptApplicant (row lock, slots)."""

    def __call__(self, cmd: ApplicationCmd) -> Application:
        job = self._run(
            self._job_of(cmd.application_id),
            lambda j: j.accept(cmd.application_id, cmd.by_user, self.clock.now()),
        )
        return job.applications[cmd.application_id]


@dataclass
class DeclineApplicant(_JobCommand):
    def __call__(self, cmd: ApplicationCmd) -> Application:
        job = self._run(
            self._job_of(cmd.application_id),
            lambda j: j.decline(cmd.application_id, cmd.by_user, self.clock.now()),
        )
        return job.applications[cmd.application_id]


@dataclass
class WithdrawApplication(_JobCommand):
    def __call__(self, cmd: ApplicationCmd) -> Application:
        job = self._run(
            self._job_of(cmd.application_id),
            lambda j: j.withdraw(cmd.application_id, cmd.by_user),
        )
        return job.applications[cmd.application_id]


@dataclass
class CancelJob(_JobCommand):
    def __call__(self, job_id: uuid.UUID, by_user: uuid.UUID, reason: str) -> Job:
        return self._run(job_id, lambda j: j.cancel(by_user, reason))


@dataclass
class CompleteJob(_JobCommand):
    def __call__(self, job_id: uuid.UUID, by_user: uuid.UUID) -> Job:
        return self._run(job_id, lambda j: j.complete(by_user))


@dataclass
class RecordNoShow(_JobCommand):
    def __call__(self, job_id: uuid.UUID, application_id: uuid.UUID, by_user: uuid.UUID) -> Job:
        return self._run(
            job_id, lambda j: j.record_no_show(application_id, by_user, self.clock.now())
        )


@dataclass
class MarkUnlocked(_JobCommand):
    """ContactUnlocked (Payments) -> the application becomes 'unlocked', which reveals the
    address to that freelancer (doc 3 boundary rule 1). Idempotent: a redelivery is a no-op.

    If the application moved on while the payment was in flight (withdrawn, job cancelled),
    the move is illegal: we skip it and log. The money side is handled by the refund saga
    (Phase 3b), never by un-cancelling a job.
    """

    def __call__(self, event: DomainEvent) -> None:
        app_id = uuid.UUID(str(event.payload["application_id"]))
        job_id = uuid.UUID(str(event.payload["job_id"]))
        try:
            self._run(job_id, lambda j: j.mark_unlocked(app_id, self.clock.now()))
        except IllegalTransition:
            logger.warning("unlock_after_application_closed", extra={"application_id": str(app_id)})


class AuditedUnitOfWork(UnitOfWork, Protocol):
    @property
    def audit(self) -> AuditWriter: ...


@dataclass(frozen=True)
class StaffCancelCmd:
    job_id: uuid.UUID
    staff_id: uuid.UUID
    reason: str
    ip: str | None = None


@dataclass
class StaffCancelJob:
    """Admin console: cancel any open/filled/in-progress job with a reason (doc 10).

    The job change, its JobCancelled event and the ``job.cancel`` audit row are one
    transaction: there is never a staff cancel without its audit trail."""

    uow: AuditedUnitOfWork

    def __call__(self, cmd: StaffCancelCmd) -> Job:
        with self.uow:
            job = self.uow.jobs.get_for_update(cmd.job_id)
            previous = job.status.value
            job.cancel_by_staff(cmd.reason)
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())
            self.uow.audit.append(
                AuditEntry(
                    actor_id=cmd.staff_id,
                    actor_kind="staff",
                    action="job.cancel",
                    entity_type="job",
                    entity_id=job.id,
                    data={"reason": cmd.reason.strip(), "previous_status": previous},
                    ip=cmd.ip,
                )
            )
            self.uow.commit()
            return job


class DueJobFinder(Protocol):
    def due_for_expiry(self, now: datetime, limit: int) -> list[uuid.UUID]: ...


@dataclass
class ExpireDueJobs:
    """BR-17 expiry sweep (doc 8: every 5 minutes, run by the worker).

    The finder's SELECT is only a hint. Each job is then locked (``FOR UPDATE``) in its own
    transaction and the aggregate re-checks the rule, so a client accepting at the same moment
    always wins: the accept holds the lock, the sweep waits, sees a filled slot, and skips.
    One transaction per job also means one bad row can't roll back the whole batch.
    """

    uow_factory: Callable[[], UnitOfWork]
    finder: DueJobFinder
    clock: Clock
    batch_size: int = 200

    def __call__(self) -> int:
        now = self.clock.now()
        expired = 0
        for job_id in self.finder.due_for_expiry(now, self.batch_size):
            uow = self.uow_factory()
            with uow:
                job = uow.jobs.get_for_update(job_id)
                if not job.expire(now):
                    continue  # no longer due; leaving the block rolls back (nothing changed)
                uow.jobs.save(job)
                uow.outbox.add(job.pull_events())
                uow.commit()
                expired += 1
        return expired


@dataclass
class InProcessJobsGateway:
    jobs: JobRepository

    def get_job(self, job_id: uuid.UUID) -> JobSummaryDTO:
        job = self.jobs.get_for_update(job_id)
        return JobSummaryDTO(
            job_id=job.id,
            client_id=job.client_id,
            category=job.category,
            city_code=job.city_code,
            title=job.title,
            area_label=job.area_label,
            pay_paise=job.pay.paise,
            slots=job.slots,
            filled_slots=job.filled_slots,
            status=job.status.value,
            urgency=job.urgency.value,
            starts_at=job.starts_at,
            ends_at=job.ends_at,
        )

    def application_for(
        self, job_id: uuid.UUID, freelancer_id: uuid.UUID
    ) -> ApplicationSummaryDTO | None:
        job = self.jobs.get_for_update(job_id)
        for app in job.applications.values():
            if app.freelancer_id == freelancer_id:
                return ApplicationSummaryDTO(app.id, job.id, app.freelancer_id, app.status.value)
        return None


# ---------------------------------------------------------- in-memory adapters (tests / local)
class InMemoryJobs:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, Job] = {}

    def get_for_update(self, job_id: uuid.UUID) -> Job:
        if job_id not in self.rows:
            raise NotFound("job")
        return self.rows[job_id]

    def job_id_for_application(self, application_id: uuid.UUID) -> uuid.UUID:
        for job in self.rows.values():
            if application_id in job.applications:
                return job.id
        raise NotFound("application")

    def save(self, job: Job) -> None:
        job.version += 1
        job.pull_status_path()
        self.rows[job.id] = job


class InMemoryUoW:
    def __init__(self) -> None:
        self.jobs = InMemoryJobs()
        self.outbox = InMemoryOutbox()
        self.keys = InMemoryRequestKeys()
        self.committed = False

    def __enter__(self) -> InMemoryUoW:
        self.committed = False
        return self

    def __exit__(self, *exc: object) -> None:
        if not self.committed:
            self.outbox.discard()  # rollback: no events leak

    def commit(self) -> None:
        self.outbox.flush()
        self.committed = True
