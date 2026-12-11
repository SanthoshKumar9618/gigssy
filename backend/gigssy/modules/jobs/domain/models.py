"""Jobs bounded context: Job aggregate root, Application entity, state machines."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import StrEnum

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent, GeoPoint, Money


# ---------------------------------------------------------------- errors
class SlotsFull(DomainError):
    code = "SLOTS_FULL"
    http_status = 409


class IllegalTransition(DomainError):
    code = "ILLEGAL_TRANSITION"
    http_status = 409


class NotJobOwner(DomainError):
    code = "NOT_JOB_OWNER"
    http_status = 403


class OwnJob(DomainError):
    """Someone tried to apply to a gig they posted themselves."""

    code = "OWN_JOB"
    http_status = 422


class AlreadyApplied(Conflict):
    """BR-04: one application per person per job."""

    code = "ALREADY_APPLIED"


class JobNotOpen(Conflict):
    """The gig was cancelled, completed or expired, so it takes no applications."""

    code = "JOB_NOT_OPEN"


class BoostRequired(DomainError):
    """BR-18: the URGENT tag is only set by a paid boost, never on create."""

    code = "BOOST_REQUIRED"
    http_status = 422


class AreaTooExact(DomainError):
    """BR-06: the public area label must not carry the address or a phone number."""

    code = "AREA_TOO_EXACT"
    http_status = 422


# ---------------------------------------------------------------- area label (BR-06)
# Every nearby worker sees `area_label` before any unlock, so it may name a neighbourhood
# ("Koramangala 5th Block", "Old Airport Road") but not a door. The app runs the same rules
# (app/src/lib/postJob.ts); both test against contracts/area_label_cases.json.
_ADDRESS_PATTERNS = [
    re.compile(r"\b\d+\s*(st|nd|rd|th)?\s*(cross|main)\b"),  # "5th Cross", "8th Main"
    re.compile(r"\b(flats?|door|plot|apt|apartments?|floor)\b"),  # flat / floor words
    re.compile(r"\b(house|h)\s*\.?\s*no\b"),  # "House no", "H.No"
    re.compile(r"#\s*\d|\bno\s*\.?\s*\d"),  # "#42", "No. 7"
    re.compile(r"^\s*\d+[a-z]?\s*[,/]"),  # starts with a door number: "12, ...", "12A/..."
    re.compile(r"\d+\s*/\s*\d+"),  # "12/3"
]


def area_label_too_exact(label: str) -> bool:
    """True when the label looks like an address or contains a PIN code / phone number."""
    text = label.lower()
    if re.search(r"\d{6,}", re.sub(r"[\s.\-]", "", text)):  # PIN code or phone number
        return True
    return any(p.search(text) for p in _ADDRESS_PATTERNS)


# ---------------------------------------------------------------- State pattern
class JobStatus(StrEnum):
    OPEN = "open"
    FILLED = "filled"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"

    def can_go_to(self, target: JobStatus) -> bool:
        return target in _JOB_TRANSITIONS[self]


_JOB_TRANSITIONS: dict[JobStatus, set[JobStatus]] = {
    JobStatus.OPEN: {
        JobStatus.FILLED,
        JobStatus.CANCELLED,
        JobStatus.EXPIRED,
        JobStatus.IN_PROGRESS,
    },
    JobStatus.FILLED: {JobStatus.OPEN, JobStatus.IN_PROGRESS, JobStatus.CANCELLED},
    JobStatus.IN_PROGRESS: {JobStatus.COMPLETED, JobStatus.CANCELLED},
    JobStatus.COMPLETED: set(),
    JobStatus.CANCELLED: set(),
    JobStatus.EXPIRED: set(),
}  # mirrors the jobs.enforce_job_transition() trigger in doc 4


class ApplicationStatus(StrEnum):
    PENDING = "pending"
    ACCEPTED = "accepted"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"
    UNLOCKED = "unlocked"
    COMPLETED = "completed"
    NO_SHOW = "no_show"
    CANCELLED = "cancelled"

    def can_go_to(self, target: ApplicationStatus) -> bool:
        return target in _APP_TRANSITIONS[self]


_APP_TRANSITIONS: dict[ApplicationStatus, set[ApplicationStatus]] = {
    ApplicationStatus.PENDING: {
        ApplicationStatus.ACCEPTED,
        ApplicationStatus.DECLINED,
        ApplicationStatus.WITHDRAWN,
        ApplicationStatus.CANCELLED,
    },
    ApplicationStatus.ACCEPTED: {
        ApplicationStatus.UNLOCKED,
        ApplicationStatus.WITHDRAWN,
        ApplicationStatus.CANCELLED,
    },
    ApplicationStatus.UNLOCKED: {
        ApplicationStatus.COMPLETED,
        ApplicationStatus.NO_SHOW,
        ApplicationStatus.WITHDRAWN,  # BR-13: allowed, no refund, slot reopens
        ApplicationStatus.CANCELLED,
    },
    ApplicationStatus.DECLINED: set(),
    ApplicationStatus.WITHDRAWN: set(),
    ApplicationStatus.COMPLETED: set(),
    ApplicationStatus.NO_SHOW: set(),
    ApplicationStatus.CANCELLED: set(),
}

SLOT_HOLDING = {ApplicationStatus.ACCEPTED, ApplicationStatus.UNLOCKED}


class Urgency(StrEnum):
    NORMAL = "normal"
    TODAY = "today"
    URGENT = "urgent"


class PayUnit(StrEnum):
    HOUR = "hour"
    HALF_DAY = "half_day"
    DAY = "day"
    FIXED = "fixed"


# ---------------------------------------------------------------- entities
@dataclass
class Application:
    id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: ApplicationStatus = ApplicationStatus.PENDING
    decided_at: datetime | None = None
    unlocked_at: datetime | None = None
    note: str | None = None
    created_at: datetime | None = None

    def _move(self, target: ApplicationStatus) -> None:
        if not self.status.can_go_to(target):
            raise IllegalTransition(f"application {self.status.value} -> {target.value}")
        self.status = target


@dataclass
class Job:
    """Aggregate root. Owns its applications; all slot rules live here."""

    id: uuid.UUID
    client_id: uuid.UUID
    category: str
    pay: Money
    slots: int
    starts_at: datetime
    ends_at: datetime
    status: JobStatus = JobStatus.OPEN
    applications: dict[uuid.UUID, Application] = field(default_factory=dict)
    version: int = 1
    city_code: str = "BLR"
    title: str = "Same-day gig"
    area_label: str = "Indiranagar"
    urgency: Urgency = Urgency.NORMAL
    pay_unit: PayUnit = PayUnit.FIXED
    description: str = "Details shared after you're accepted."
    location: GeoPoint | None = None  # exact pin; the feed only shows distance + area_label
    address_enc: bytes = b""  # encrypted; revealed only to the client and unlocked freelancers
    pay_note: str | None = None
    pano_media_id: uuid.UUID | None = None
    cancelled_at: datetime | None = None
    completed_at: datetime | None = None
    _events: list[DomainEvent] = field(default_factory=list, repr=False)
    # Every status step taken since load, in order. The DB trigger allows only single-step
    # moves (open -> in_progress -> completed), so the repository replays each step.
    _status_path: list[JobStatus] = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        if not 1 <= self.slots <= 20:
            raise DomainError("slots must be 1..20")
        if self.ends_at <= self.starts_at:
            raise DomainError("job must end after it starts")

    def pull_status_path(self) -> list[JobStatus]:
        path, self._status_path = self._status_path, []
        return path

    # -- queries
    @property
    def filled_slots(self) -> int:
        return sum(1 for a in self.applications.values() if a.status in SLOT_HOLDING)

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    # -- commands
    def add_application(
        self, app_id: uuid.UUID, freelancer_id: uuid.UUID, note: str | None = None
    ) -> Application:
        if freelancer_id == self.client_id:
            raise OwnJob("cannot apply to your own job")
        if any(a.freelancer_id == freelancer_id for a in self.applications.values()):
            raise AlreadyApplied("already applied")
        if self.status is JobStatus.FILLED:
            raise SlotsFull("every slot is taken")
        if self.status is not JobStatus.OPEN:
            raise JobNotOpen("job is not open")
        app = Application(app_id, self.id, freelancer_id, note=note)
        self.applications[app_id] = app
        self._record(
            "ApplicationSubmitted",
            {"application_id": str(app_id), "freelancer_id": str(freelancer_id)},
        )
        return app

    def accept(self, application_id: uuid.UUID, by_user: uuid.UUID, now: datetime) -> Application:
        if by_user != self.client_id:
            raise NotJobOwner()
        if self.status is not JobStatus.OPEN:
            raise SlotsFull() if self.status is JobStatus.FILLED else Conflict("job is not open")
        if self.filled_slots >= self.slots:
            raise SlotsFull()
        app = self._app(application_id)
        app._move(ApplicationStatus.ACCEPTED)
        app.decided_at = now
        self._record(
            "ApplicantAccepted",
            {"application_id": str(app.id), "freelancer_id": str(app.freelancer_id)},
        )
        if self.filled_slots == self.slots:
            self._move(JobStatus.FILLED)
        return app

    def decline(self, application_id: uuid.UUID, by_user: uuid.UUID, now: datetime) -> Application:
        if by_user != self.client_id:
            raise NotJobOwner()
        app = self._app(application_id)
        app._move(ApplicationStatus.DECLINED)
        app.decided_at = now
        return app

    def mark_unlocked(self, application_id: uuid.UUID, now: datetime | None = None) -> None:
        """Called when Payments reports ContactUnlocked. Idempotent."""
        app = self._app(application_id)
        if app.status is ApplicationStatus.UNLOCKED:
            return
        app._move(ApplicationStatus.UNLOCKED)
        app.unlocked_at = now

    def withdraw(self, application_id: uuid.UUID, by_user: uuid.UUID) -> None:
        app = self._app(application_id)
        if by_user != app.freelancer_id:
            raise DomainError("only the applicant can withdraw")
        held_slot = app.status in SLOT_HOLDING
        after_unlock = app.status is ApplicationStatus.UNLOCKED
        app._move(ApplicationStatus.WITHDRAWN)
        self._record(
            "ApplicationWithdrawn",
            {
                "application_id": str(app.id),
                "freelancer_id": str(app.freelancer_id),
                "held_slot": str(held_slot).lower(),
                # BR-13: withdrawing after unlock forfeits the fee; Payments must not refund.
                "after_unlock": str(after_unlock).lower(),
            },
        )
        if held_slot and self.status is JobStatus.FILLED:
            self._move(JobStatus.OPEN)  # free the slot again

    def cancel(self, by_user: uuid.UUID, reason: str = "client_cancelled") -> None:
        if by_user != self.client_id:
            raise NotJobOwner()
        self._cancel(reason)

    def cancel_by_staff(self, reason: str) -> None:
        """Doc 10 admin: manual cancel with a reason (fake post, safety, duplicate...).
        Same effects as a client cancel; the reason and the staff id go to the audit log."""
        if not reason.strip():
            raise DomainError("a reason is required")
        self._cancel(f"staff: {reason.strip()}")

    def _cancel(self, reason: str) -> None:
        self._move(JobStatus.CANCELLED)  # 409 ILLEGAL_TRANSITION if already closed
        self.cancelled_at = datetime.now(UTC)
        affected: list[str] = []
        for app in self.applications.values():
            if app.status.can_go_to(ApplicationStatus.CANCELLED):
                if app.status is ApplicationStatus.UNLOCKED:
                    affected.append(str(app.id))
                app._move(ApplicationStatus.CANCELLED)
        self._record(
            "JobCancelled", {"reason": reason, "affected_application_ids": ",".join(affected)}
        )

    def is_due_to_expire(self, now: datetime) -> bool:
        """BR-17: an open job expires at its start time if no slot was filled."""
        return self.status is JobStatus.OPEN and self.filled_slots == 0 and now >= self.starts_at

    def expire(self, now: datetime) -> bool:
        """Run by the expiry sweep. Returns False (and changes nothing) when the job is no longer
        due, e.g. a client accepted someone between the sweep's SELECT and this row lock."""
        if not self.is_due_to_expire(now):
            return False
        self._move(JobStatus.EXPIRED)
        affected: list[str] = []
        for app in self.applications.values():
            if app.status is ApplicationStatus.PENDING:  # nobody was hired; close the tracker
                app._move(ApplicationStatus.CANCELLED)
                affected.append(str(app.id))
        self._record("JobExpired", {"cancelled_application_ids": ",".join(affected)})
        return True

    def record_no_show(self, application_id: uuid.UUID, by_user: uuid.UUID, now: datetime) -> None:
        """BR-14: Client may mark a no-show only after start time + 30 min."""
        if by_user != self.client_id:
            raise NotJobOwner()
        if now < self.starts_at + timedelta(minutes=30):
            raise Conflict("cannot mark no-show before start + 30 minutes")
        app = self._app(application_id)
        app._move(ApplicationStatus.NO_SHOW)
        self._record(
            "NoShowRecorded",
            {"application_id": str(app.id), "freelancer_id": str(app.freelancer_id)},
        )
        # The no-show no longer holds a slot. A full job reopens so the client can hire a
        # replacement the same day (same as a withdrawal, BR-13). Without this the row broke
        # the DB rule "filled => every slot taken", caught by the Phase 4b test.
        if self.status is JobStatus.FILLED and self.filled_slots < self.slots:
            self._move(JobStatus.OPEN)

    def complete(self, by_user: uuid.UUID) -> None:
        if by_user != self.client_id:
            raise NotJobOwner()
        if self.status in {JobStatus.OPEN, JobStatus.FILLED}:
            self._move(JobStatus.IN_PROGRESS)
        self._move(JobStatus.COMPLETED)
        self.completed_at = datetime.now(UTC)
        completed_apps: list[str] = []
        freelancers: list[str] = []
        for app in self.applications.values():
            if app.status is ApplicationStatus.UNLOCKED:
                app._move(ApplicationStatus.COMPLETED)
                completed_apps.append(str(app.id))
                freelancers.append(str(app.freelancer_id))
            elif app.status in {ApplicationStatus.PENDING, ApplicationStatus.ACCEPTED}:
                # The gig is over: a waiting or accepted-but-unpaid application closes too, so
                # nobody can pay to unlock a finished gig (audit 11 Dec 2026, P4).
                app._move(ApplicationStatus.CANCELLED)
        self._record(
            "GigCompleted",
            {"application_ids": ",".join(completed_apps), "freelancer_ids": ",".join(freelancers)},
        )

    # -- internals
    def _app(self, application_id: uuid.UUID) -> Application:
        try:
            return self.applications[application_id]
        except KeyError:
            raise DomainError("application not on this job") from None

    def _move(self, target: JobStatus) -> None:
        if not self.status.can_go_to(target):
            raise IllegalTransition(f"job {self.status.value} -> {target.value}")
        self.status = target
        self._status_path.append(target)

    def _record(self, type_: str, payload: dict[str, str]) -> None:
        # client_id + title (additive, still v1) let consumers such as Notifications address
        # and phrase an alert without calling back into Jobs.
        base = {"job_id": str(self.id), "client_id": str(self.client_id), "title": self.title}
        self._events.append(DomainEvent(type_, self.id, {**base, **payload}))
