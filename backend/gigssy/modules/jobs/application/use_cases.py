"""Jobs application layer: ports, eligibility specifications, feed ranker, use cases."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from gigssy.modules.jobs import ApplicationSummaryDTO, JobSummaryDTO
from gigssy.modules.jobs.domain.models import Application, BoostRequired, Job, PayUnit, Urgency
from gigssy.shared.kernel import (
    Clock,
    DomainError,
    DomainEvent,
    GeoPoint,
    Money,
    NotFound,
    new_id,
)
from gigssy.shared.outbox import EventOutbox, InMemoryOutbox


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


class ApplicantDirectory(Protocol):
    def profile_for(self, user_id: uuid.UUID, client_id: uuid.UUID) -> ApplicantProfile: ...


class CategoryRules(Protocol):
    def requires_police_check(self, category: str) -> bool: ...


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


class Blocked(NotEligible):
    code = "BLOCKED"


class EligibilityRule(Protocol):
    def check(self, who: ApplicantProfile, job: Job) -> None:
        """Raise NotEligible if the rule fails."""
        ...


class NotSuspended:
    def check(self, who: ApplicantProfile, job: Job) -> None:
        if who.suspended:
            raise AccountSuspended()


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
    return [NotSuspended(), KycVerified(), PoliceClearedIfRequired(rules), NotBlockedByClient()]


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
    city_code: str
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


@dataclass
class PostJob:
    uow: UnitOfWork
    directory: ApplicantDirectory
    cipher: AddressCipher | None = None

    def __call__(self, cmd: PostJobCmd) -> Job:
        who = self.directory.profile_for(cmd.client_id, cmd.client_id)
        if who.suspended:
            raise AccountSuspended()
        if not who.kyc_verified:
            raise KycRequired()
        if cmd.urgency is Urgency.URGENT:
            # BR-18: URGENT comes only from a paid boost (POST /boosts), never free on create.
            raise BoostRequired("URGENT requires a paid boost; post as normal or today first")
        job = Job(
            id=new_id(),
            client_id=cmd.client_id,
            category=cmd.category,
            pay=cmd.pay,
            slots=cmd.slots,
            starts_at=cmd.starts_at,
            ends_at=cmd.ends_at,
            city_code=cmd.city_code,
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
            self.uow.jobs.save(job)
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "JobPosted",
                        job.id,
                        {
                            "job_id": str(job.id),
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
