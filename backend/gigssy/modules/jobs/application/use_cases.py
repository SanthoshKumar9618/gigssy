"""Jobs application layer: ports, eligibility specifications, feed ranker, use cases."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from gigssy.modules.jobs.domain.models import (
    AUTO_DONE_AFTER,
    Application,
    AreaTooExact,
    BoostRequired,
    IllegalTransition,
    Job,
    JobEdit,
    NotJobOwner,
    PayUnit,
    Urgency,
    area_label_too_exact,
)
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.idempotency import InMemoryRequestKeys, RequestKeys, request_hash
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Forbidden,
    GeoPoint,
    Money,
    NotFound,
    SystemClock,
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

    def delete_draft(self, draft_id: uuid.UUID, client_id: uuid.UUID) -> None:
        """The draft this gig was made from (6.4); nothing happens when it is gone already."""
        ...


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


class WorkerUnavailable(NotEligible):
    """The applicant is suspended. The client isn't told why: that is between them and us."""

    code = "WORKER_UNAVAILABLE"


class PlanRequiredToApply(NotEligible):
    code = "PLAN_REQUIRED"
    http_status = 402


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
    draft_id: uuid.UUID | None = None  # 6.4: deleted together with the gig's creation
    invite: tuple[uuid.UUID, ...] = ()  # 6.8: favourites who hear about it first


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
    favourites: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None
    clock: Clock = field(default_factory=SystemClock)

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
        # Somebody who stopped being a favourite since (blocked, suspended, deleted, rated lower)
        # is left out: the gig is worth more than an error about one name.
        known = self.favourites(cmd.client_id) if cmd.invite and self.favourites else frozenset()
        job.publish(known & frozenset(cmd.invite), self.clock.now())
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
            if cmd.draft_id:
                self.uow.jobs.delete_draft(cmd.draft_id, cmd.client_id)
            self.uow.outbox.add(job.pull_events())
            self.uow.commit()
            return job


@dataclass(frozen=True)
class ApplyToJobCmd:
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    note: str | None = None


@dataclass
class ApplyToJob:
    """Other modules are asked while no transaction is open here. Each of them uses its own
    database connection, so asking while holding one let a few people applying at once use up
    the pool and wait for each other (29 Dec 2026). The gig is checked again under the lock."""

    uow: UnitOfWork
    directory: ApplicantDirectory
    rules: list[EligibilityRule]
    clock: Clock = field(default_factory=SystemClock)
    may_apply: Callable[[uuid.UUID], bool] | None = None  # Payments: an active plan?

    def _load(self, cmd: ApplyToJobCmd) -> Job:
        job = self.uow.jobs.get_for_update(cmd.job_id)
        if not job.can_be_seen_by(cmd.freelancer_id, self.clock.now()):
            raise NotFound("job")  # the same answer as its page
        return job

    def __call__(self, cmd: ApplyToJobCmd) -> Application:
        with self.uow:
            job = self._load(cmd)
        who = self.directory.profile_for(cmd.freelancer_id, job.client_id)
        for rule in self.rules:
            rule.check(who, job)
        job.ensure_can_apply(cmd.freelancer_id)
        # Asked last, after the gig itself said yes: nobody pays for a plan and is then
        # told the gig is full.
        if self.may_apply is not None and not self.may_apply(cmd.freelancer_id):
            raise PlanRequiredToApply("choose a plan to apply to gigs")
        with self.uow:
            job = self._load(cmd)  # it may have filled or closed meanwhile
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
    """POST /applications/{id}/accept: same rules as AcceptApplicant (row lock, slots), and
    neither side may be suspended. That is asked while no transaction is open, see ApplyToJob."""

    directory: ApplicantDirectory

    def __call__(self, cmd: ApplicationCmd) -> Application:
        with self.uow:
            job_id = self.uow.jobs.job_id_for_application(cmd.application_id)
            job = self.uow.jobs.get_for_update(job_id)
        if job.client_id != cmd.by_user:
            raise NotJobOwner()
        if self.directory.profile_for(cmd.by_user, cmd.by_user).suspended:
            raise AccountSuspended("your account is suspended")
        worker = job.applications[cmd.application_id].freelancer_id
        if self.directory.profile_for(worker, cmd.by_user).suspended:
            raise WorkerUnavailable("this person can't be hired right now; pick someone else")
        job = self._run(
            job_id,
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
class MarkArrived(_JobCommand):
    def __call__(self, cmd: ApplicationCmd) -> None:
        self._run(
            self._job_of(cmd.application_id),
            lambda j: j.arrive(cmd.application_id, cmd.by_user, self.clock.now()),
        )


@dataclass
class CancelJob(_JobCommand):
    def __call__(self, job_id: uuid.UUID, by_user: uuid.UUID, reason: str) -> Job:
        return self._run(job_id, lambda j: j.cancel(by_user, reason, self.clock.now()))


@dataclass
class CloseForDeletedClient(_JobCommand):
    def __call__(self, job_id: uuid.UUID) -> Job:
        return self._run(job_id, lambda j: j.close_for_deleted_client(self.clock.now()))


@dataclass
class CompleteJob(_JobCommand):
    def __call__(self, job_id: uuid.UUID, by_user: uuid.UUID) -> Job:
        return self._run(job_id, lambda j: j.complete(by_user, self.clock.now()))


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


@dataclass
class EditJob:
    """The client changes a posted gig (6.4). The old and new pay, hours and people needed go to
    the audit log, so "the gig was different" can be checked later. The texts don't: that log can
    never be erased, and people write personal things in them."""

    uow: AuditedUnitOfWork
    directory: ApplicantDirectory
    clock: Clock

    def __call__(self, job_id: uuid.UUID, by_user: uuid.UUID, change: JobEdit) -> Job:
        who = self.directory.profile_for(by_user, by_user)
        if who.suspended:
            raise AccountSuspended()
        with self.uow:
            job = self.uow.jobs.get_for_update(job_id)
            changed = job.edit(by_user, change, self.clock.now())
            if not changed:
                return job  # a retry, or nothing was touched: no event, no audit row
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())
            before, after = ({k: _plain(v[i]) for k, v in changed.items()} for i in (0, 1))
            for side in (before, after):
                if "pay" in side:
                    side["pay_paise"] = side.pop("pay")
            texts = [k for k in ("title", "description") if k in changed]
            for k in texts:
                before.pop(k)
                after.pop(k)
            self.uow.audit.append(
                AuditEntry(
                    actor_id=by_user,
                    actor_kind="user",
                    action="job.edit",
                    entity_type="job",
                    entity_id=job.id,
                    data={"before": before, "after": after, "texts_changed": texts},
                )
            )
            self.uow.commit()
            return job


def _plain(value: object) -> object:
    if isinstance(value, Money):
        return value.paise
    return value.isoformat() if isinstance(value, datetime) else value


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


@dataclass(frozen=True)
class StaffGigCmd:
    job_id: uuid.UUID
    staff_id: uuid.UUID
    reason: str
    ip: str | None = None


@dataclass
class StaffCorrectJob:
    """A6: put a gig back that was marked as done by mistake, or hide it while staff check it.
    The change, its event and its audit row are one transaction, like a staff cancel."""

    uow: AuditedUnitOfWork
    clock: Clock
    # Reviews' answer (composition root): did anybody rate somebody on this gig?
    rated: Callable[[uuid.UUID], bool] | None = None

    def reopen(self, cmd: StaffGigCmd) -> None:
        # Asked before the lock: it uses its own connection (see ApplyToJob). A rating that
        # lands in between stays with the gig and does no harm.
        if self.rated is not None and self.rated(cmd.job_id):
            raise Conflict("somebody already rated this gig")
        self._change(cmd, "job.reopen", lambda job, now: job.reopen(now))

    def hide(self, cmd: StaffGigCmd) -> None:
        self._change(cmd, "job.hide", lambda job, now: job.set_hidden(True, now))

    def show(self, cmd: StaffGigCmd) -> None:
        self._change(cmd, "job.show", lambda job, now: job.set_hidden(False, now))

    def _change(
        self, cmd: StaffGigCmd, action: str, change: Callable[[Job, datetime], None]
    ) -> None:
        if not cmd.reason.strip():
            raise DomainError("a reason is required")
        with self.uow:
            job = self.uow.jobs.get_for_update(cmd.job_id)
            on_it = {a.freelancer_id for a in job.applications.values()}
            if cmd.staff_id == job.client_id or cmd.staff_id in on_it:
                raise Forbidden("you are part of this gig; another admin has to do this")
            change(job, self.clock.now())
            self.uow.jobs.save(job)
            self.uow.outbox.add(job.pull_events())
            self.uow.audit.append(
                AuditEntry(
                    actor_id=cmd.staff_id,
                    actor_kind="staff",
                    action=action,
                    entity_type="job",
                    entity_id=job.id,
                    data={"reason": cmd.reason.strip()},
                    ip=cmd.ip,
                )
            )
            self.uow.commit()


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


class ForgottenJobFinder(Protocol):
    def ended_before(self, ended: datetime, limit: int) -> list[uuid.UUID]: ...


@dataclass
class CompleteForgottenJobs:
    """Gigs with hired people that nobody marked as done, 24 hours after the end: without this
    the workers never get their credit or rating. Same shape as the expiry sweep: the SELECT is
    a hint, the aggregate decides under the row lock, one transaction per gig."""

    uow_factory: Callable[[], UnitOfWork]
    finder: ForgottenJobFinder
    clock: Clock
    batch_size: int = 200

    def __call__(self) -> int:
        now = self.clock.now()
        closed = 0
        for job_id in self.finder.ended_before(now - AUTO_DONE_AFTER, self.batch_size):
            uow = self.uow_factory()
            with uow:
                job = uow.jobs.get_for_update(job_id)
                if not job.auto_complete(now):
                    continue
                uow.jobs.save(job)
                uow.outbox.add(job.pull_events())
                uow.commit()
                closed += 1
        return closed


class HeldJobFinder(Protocol):
    def due_to_announce(self, now: datetime, limit: int) -> list[uuid.UUID]: ...


@dataclass
class AnnounceDueJobs:
    """6.8, every minute: gigs whose invited people had their 30 minutes. One locked transaction
    per gig, like the expiry sweep, so two workers can't send the alert twice."""

    uow_factory: Callable[[], UnitOfWork]
    finder: HeldJobFinder
    clock: Clock
    batch_size: int = 200

    def __call__(self) -> int:
        now = self.clock.now()
        done = 0
        for job_id in self.finder.due_to_announce(now, self.batch_size):
            uow = self.uow_factory()
            with uow:
                job = uow.jobs.get_for_update(job_id)
                if not job.announce(now):
                    continue
                uow.jobs.save(job)
                uow.outbox.add(job.pull_events())
                uow.commit()
                done += 1
        return done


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

    def delete_draft(self, draft_id: uuid.UUID, client_id: uuid.UUID) -> None:
        pass  # drafts only exist in Postgres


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
