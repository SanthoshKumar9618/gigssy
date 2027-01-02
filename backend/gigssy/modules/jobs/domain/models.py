"""Jobs bounded context: Job aggregate root, Application entity, state machines."""

from __future__ import annotations

import math
import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from zoneinfo import ZoneInfo

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent, GeoPoint, Money, NotFound

# ---------------------------------------------------------------- errors
# Everyone may know roughly where a gig is; the exact pin follows the rules of the gig's own page.
# The pin is moved to the middle of a fixed square, about 550 m wide. Always the same point: a
# random shift could be averaged away by asking often. Anything a stranger can measure (distance,
# radius filter, sort order, page cursor, map) must use this point, never the pin.
APPROX_DEG = 0.005
IST = ZoneInfo("Asia/Kolkata")


def approximate(pin: GeoPoint) -> GeoPoint:
    return GeoPoint(
        (math.floor((pin.lat + 90) / APPROX_DEG) + 0.5) * APPROX_DEG - 90,
        (math.floor((pin.lng + 180) / APPROX_DEG) + 0.5) * APPROX_DEG - 180,
    )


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


class GigLocked(Conflict):
    """Someone is accepted (or the gig is closed or started): its terms can't change any more."""

    code = "GIG_LOCKED"


class GigNotStarted(Conflict):
    """Nobody can have worked yet, so the gig can't be marked as done."""

    code = "GIG_NOT_STARTED"


class GigOver(Conflict):
    """People were hired and the time is over: cancelling now would take away their credit."""

    code = "GIG_OVER"


class NotOnGig(Conflict):
    """Only a worker with an unlocked contact, on a gig that isn't over, can say "I've arrived"."""

    code = "NOT_ON_GIG"


class ArrivalClosed(Conflict):
    """Outside the hours around the gig, "I've arrived" can only be a mistake."""

    code = "ARRIVAL_CLOSED"


class StartPassed(DomainError):
    code = "START_PASSED"
    http_status = 422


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
    JobStatus.IN_PROGRESS: {JobStatus.COMPLETED, JobStatus.CANCELLED, JobStatus.EXPIRED},
    JobStatus.COMPLETED: {JobStatus.IN_PROGRESS},  # only by staff: Job.reopen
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
        ApplicationStatus.COMPLETED,  # hired is hired: opening the contact is free and optional
        ApplicationStatus.NO_SHOW,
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

# A gig nobody marks as done is closed by itself this long after its end. Until then the client
# can still say who didn't come.
AUTO_DONE_AFTER = timedelta(hours=24)
# Staff can put a gig marked as done by mistake back this long (A6), as long as people can rate.
REOPEN_WITHIN = timedelta(hours=48)

# "I've arrived" (6.7) opens this long before the start and closes when the gig ends.
ARRIVE_BEFORE = timedelta(hours=2)

# Invites (6.8): the invited people have the gig to themselves this long. A gig that would then
# have less than ``PUBLIC_AT_LEAST`` left before its start is public at once instead.
INVITE_HEAD_START = timedelta(minutes=30)
PUBLIC_AT_LEAST = timedelta(minutes=30)
MAX_INVITES = 20

SLOT_HOLDING = {ApplicationStatus.ACCEPTED, ApplicationStatus.UNLOCKED}
# A finished gig keeps showing how many people did it.
FILLS_A_SLOT = SLOT_HOLDING | {ApplicationStatus.COMPLETED}


class Urgency(StrEnum):
    NORMAL = "normal"
    TODAY = "today"
    URGENT = "urgent"


class StartsWhen(StrEnum):
    """The feed's "Starts" filter (6.5). Days are days in India."""

    SOON = "soon"  # within 2 hours, or already running with a free place
    TODAY = "today"
    TOMORROW = "tomorrow"
    WEEK = "week"  # today and the 6 days after it


@dataclass(frozen=True)
class GigFilter:
    """What a person looks for, the same on the list and on the map."""

    categories: tuple[str, ...] | None = None
    search: str | None = None
    starts_from: datetime | None = None
    starts_before: datetime | None = None
    min_pay_paise: int | None = None  # for the whole gig: hourly pay counts all its hours


def start_window(when: StartsWhen | None, now: datetime) -> tuple[datetime | None, datetime | None]:
    """(from, before) for the gig's start. Without a "from", running gigs are found too."""
    if when is None:
        return None, None
    if when is StartsWhen.SOON:
        return None, now + timedelta(hours=2)
    today = now.astimezone(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    if when is StartsWhen.TOMORROW:
        return today + timedelta(days=1), today + timedelta(days=2)
    return None, today + timedelta(days=1 if when is StartsWhen.TODAY else 7)


class PayUnit(StrEnum):
    HOUR = "hour"
    HALF_DAY = "half_day"
    DAY = "day"
    FIXED = "fixed"


# ---------------------------------------------------------------- entities
@dataclass(frozen=True)
class JobEdit:
    """What the client wants to change; None = leave it. The category, the place and the pay
    unit stay: they decide who was alerted and what applicants agreed to come for."""

    title: str | None = None
    description: str | None = None
    pay: Money | None = None
    slots: int | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None


@dataclass
class Application:
    id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: ApplicationStatus = ApplicationStatus.PENDING
    decided_at: datetime | None = None
    unlocked_at: datetime | None = None
    arrived_at: datetime | None = None  # the worker's own word, not a position (6.7)
    pay_received: bool = False  # the worker's own word too; read only here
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
    location: GeoPoint | None = None  # exact pin; lists and maps only ever use approximate()
    address_enc: bytes = b""  # encrypted; revealed only to the client and unlocked freelancers
    pay_note: str | None = None
    pano_media_id: uuid.UUID | None = None
    cancelled_at: datetime | None = None
    completed_at: datetime | None = None
    invited: frozenset[uuid.UUID] = frozenset()  # told first (6.8)
    public_from: datetime | None = None  # until then only the invited can find it; None = public
    announced: bool = True  # "new gig near you" went out (or was never held back)
    hidden_at: datetime | None = None  # staff are checking it (A6): nobody new finds it
    reopened_at: datetime | None = None  # staff put it back after "done" (A6)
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
        return sum(1 for a in self.applications.values() if a.status in FILLS_A_SLOT)

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    def is_public(self, now: datetime) -> bool:
        return self.public_from is None or now >= self.public_from

    def can_be_seen_by(self, user_id: uuid.UUID, now: datetime) -> bool:
        if user_id == self.client_id:
            return True
        if self.hidden_at and all(a.freelancer_id != user_id for a in self.applications.values()):
            return False
        return self.is_public(now) or user_id in self.invited

    def can_edit(self, now: datetime) -> bool:
        """Until someone is accepted. After that the person counts on what they agreed to, and
        may have paid to unlock the contact."""
        return self.status is JobStatus.OPEN and self.filled_slots == 0 and now < self.starts_at

    # -- commands
    def publish(self, invited: frozenset[uuid.UUID], now: datetime) -> None:
        """Once, when it is posted. With invited people everybody else waits (6.8)."""
        self.invited = invited - {self.client_id}
        opens = now + INVITE_HEAD_START
        if self.invited and self.starts_at >= opens + PUBLIC_AT_LEAST:
            self.public_from, self.announced = opens, False
        else:
            self._announce()
        for worker in sorted(self.invited, key=str):
            until = self.public_from.isoformat() if self.public_from else None
            self._record("GigInvited", {"user_id": str(worker), "public_from": until or ""})

    def announce(self, now: datetime) -> bool:
        """Run by the worker once the invited people had their time. A gig that closed or filled
        up meanwhile needs no alert. False = not due (any more), nothing changed."""
        if self.announced or self.hidden_at or not self.is_public(now):
            return False
        self.announced = True
        if self.status is JobStatus.OPEN and now < self.ends_at:
            self._announce()
        return True

    def _announce(self) -> None:
        self._record(
            "JobPosted",
            {
                "category": self.category,
                "city": self.city_code,
                "area_label": self.area_label,
                "starts_at": self.starts_at.isoformat(),
                "pay_paise": self.pay.paise,
                "pay_unit": self.pay_unit.value,
                "urgency": self.urgency.value,
                # Doc 6: rounded to 3 decimals (~100 m), never the exact pin.
                "lat": round(self.location.lat, 3) if self.location else None,
                "lng": round(self.location.lng, 3) if self.location else None,
                "invited_ids": ",".join(sorted(map(str, self.invited))),  # they know already
            },
        )

    def edit(self, by_user: uuid.UUID, change: JobEdit, now: datetime) -> dict[str, list[object]]:
        """Returns what really changed, ``{field: [before, after]}``. New pay or new hours are
        told to everybody still waiting for an answer (JobChanged)."""
        if by_user != self.client_id:
            raise NotJobOwner()
        if not self.can_edit(now):
            raise GigLocked("a gig can be edited until someone is accepted or it starts")
        starts, ends = change.starts_at or self.starts_at, change.ends_at or self.ends_at
        if ends <= starts:
            raise DomainError("job must end after it starts")
        if starts <= now:
            raise StartPassed("choose a start time that is still to come")
        wanted: dict[str, object] = {
            "title": change.title or self.title,
            "description": change.description or self.description,
            "pay": change.pay or self.pay,
            "slots": change.slots or self.slots,
            "starts_at": starts,
            "ends_at": ends,
        }
        changed = {k: [getattr(self, k), v] for k, v in wanted.items() if getattr(self, k) != v}
        for k, (_before, after) in changed.items():
            setattr(self, k, after)
        if "starts_at" in changed and self.urgency is not Urgency.URGENT:
            today = starts.astimezone(IST).date() == now.astimezone(IST).date()
            self.urgency = Urgency.TODAY if today else Urgency.NORMAL
        if self.public_from and now < self.public_from > starts - PUBLIC_AT_LEAST:
            self.public_from = now  # moved forward: nobody else would get to see it
        waiting = [
            str(a.freelancer_id)
            for a in self.applications.values()
            if a.status is ApplicationStatus.PENDING
        ]
        what = [
            name
            for name, keys in (("pay", {"pay"}), ("time", {"starts_at", "ends_at"}))
            if keys & changed.keys()
        ]
        if waiting and what:
            self._record(
                "JobChanged",
                {
                    "changed": ",".join(what),
                    "freelancer_ids": ",".join(waiting),
                    "pay_paise": str(self.pay.paise),
                    "starts_at": self.starts_at.isoformat(),
                },
            )
        return changed

    def ensure_can_apply(self, freelancer_id: uuid.UUID) -> None:
        if freelancer_id == self.client_id:
            raise OwnJob("cannot apply to your own job")
        if any(a.freelancer_id == freelancer_id for a in self.applications.values()):
            raise AlreadyApplied("already applied")
        if self.status is JobStatus.FILLED:
            raise SlotsFull("every slot is taken")
        if self.status is not JobStatus.OPEN:
            raise JobNotOpen("job is not open")

    def add_application(
        self, app_id: uuid.UUID, freelancer_id: uuid.UUID, note: str | None = None
    ) -> Application:
        self.ensure_can_apply(freelancer_id)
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
            waiting = [
                str(a.freelancer_id)
                for a in self.applications.values()
                if a.status is ApplicationStatus.PENDING
            ]
            if waiting:  # they stay in line: a place opens again when somebody withdraws
                self._record("JobFilled", {"freelancer_ids": ",".join(waiting)})
        return app

    def decline(self, application_id: uuid.UUID, by_user: uuid.UUID, now: datetime) -> Application:
        if by_user != self.client_id:
            raise NotJobOwner()
        app = self._app(application_id)
        app._move(ApplicationStatus.DECLINED)
        app.decided_at = now
        self._record(
            "ApplicationDeclined",
            {"application_id": str(app.id), "freelancer_id": str(app.freelancer_id)},
        )
        return app

    def mark_unlocked(self, application_id: uuid.UUID, now: datetime | None = None) -> None:
        """Called when Payments reports ContactUnlocked. Idempotent."""
        app = self._app(application_id)
        if app.status is ApplicationStatus.UNLOCKED:
            return
        app._move(ApplicationStatus.UNLOCKED)
        app.unlocked_at = now

    def arrive(self, application_id: uuid.UUID, by_user: uuid.UUID, now: datetime) -> None:
        """The worker says they are there; the client is told. Again = no change: the first time
        is kept. It changes no status: the client still decides who came (BR-14)."""
        app = self._app(application_id)
        if by_user != app.freelancer_id:
            raise NotFound("application")
        if app.arrived_at is not None:
            return
        if app.status is not ApplicationStatus.UNLOCKED:
            raise NotOnGig("you can say this once the contact is unlocked, until the gig is over")
        if not self.starts_at - ARRIVE_BEFORE <= now <= self.ends_at:
            raise ArrivalClosed("only from 2 hours before the start until the end of the gig")
        app.arrived_at = now
        self._record(
            "WorkerArrived",
            {"application_id": str(app.id), "freelancer_id": str(app.freelancer_id)},
        )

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
        self._close_if_nobody_left()

    def _worked(self, now: datetime) -> bool:
        """People were hired and the gig's time is over."""
        return self.filled_slots > 0 and now >= self.ends_at

    def cancel(
        self, by_user: uuid.UUID, reason: str = "client_cancelled", now: datetime | None = None
    ) -> None:
        if by_user != self.client_id:
            raise NotJobOwner()
        if self.status.can_go_to(JobStatus.CANCELLED) and self._worked(now or datetime.now(UTC)):
            raise GigOver("this gig is over: mark it as done, or mark who didn't come")
        self._cancel(reason)

    def cancel_by_staff(self, reason: str) -> None:
        """Doc 10 admin: manual cancel with a reason (fake post, safety, duplicate...).
        Same effects as a client cancel; the reason and the staff id go to the audit log."""
        if not reason.strip():
            raise DomainError("a reason is required")
        self._cancel(f"staff: {reason.strip()}")

    def close_for_deleted_client(self, now: datetime) -> None:
        """The client's account goes away: a gig that was worked still counts for the workers."""
        if self._worked(now):
            self._complete(now)
        else:
            self._cancel("client_cancelled: account deleted")

    def _cancel(self, reason: str) -> None:
        self._move(JobStatus.CANCELLED)  # 409 ILLEGAL_TRANSITION if already closed
        self.cancelled_at = datetime.now(UTC)
        affected: list[str] = []
        hired: list[str] = []  # told not to come; the others only that their application closed
        waiting: list[str] = []
        for app in self.applications.values():
            if app.status.can_go_to(ApplicationStatus.CANCELLED):
                if app.status is ApplicationStatus.UNLOCKED:
                    affected.append(str(app.id))
                people = hired if app.status in SLOT_HOLDING else waiting
                people.append(str(app.freelancer_id))
                app._move(ApplicationStatus.CANCELLED)
        self._record(
            "JobCancelled",
            {
                "reason": reason,
                "affected_application_ids": ",".join(affected),
                "hired_freelancer_ids": ",".join(hired),
                "waiting_freelancer_ids": ",".join(waiting),
                "starts_at": self.starts_at.isoformat(),
            },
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
        self._close_if_nobody_left()

    def _close_if_nobody_left(self) -> None:
        """A gig staff put back has begun, so it can't go back to "open" and wait for others."""
        if self.status is JobStatus.IN_PROGRESS and self.filled_slots == 0:
            self._move(JobStatus.EXPIRED)

    # -- staff (A6)
    def reopen(self, now: datetime) -> None:
        """Marked as done by mistake: the people on it are on it again. Applications that were
        still waiting stay closed: those people were told."""
        if self.status is not JobStatus.COMPLETED or self.completed_at is None:
            raise Conflict("only a gig that is done can be put back")
        if now - self.completed_at > REOPEN_WITHIN:
            raise Conflict("a gig can be put back only within 48 hours after it was done")
        if any(a.pay_received for a in self.applications.values()):
            raise Conflict("a worker already marked the pay as received")
        self._move(JobStatus.IN_PROGRESS)
        self.completed_at, self.reopened_at = None, now
        people: list[str] = []
        for app in self.applications.values():
            if app.status is ApplicationStatus.COMPLETED:
                # Not an ordinary step, so not in _APP_TRANSITIONS: accept() and
                # mark_unlocked() must keep refusing a finished application.
                app.status = (
                    ApplicationStatus.UNLOCKED if app.unlocked_at else ApplicationStatus.ACCEPTED
                )
                people.append(str(app.freelancer_id))
        self._record("GigReopened", {"freelancer_ids": ",".join(people)})

    def set_hidden(self, hidden: bool, now: datetime) -> None:
        """The people on the gig and those who applied still see it; nobody new does."""
        if self.status not in {JobStatus.OPEN, JobStatus.FILLED, JobStatus.IN_PROGRESS}:
            raise Conflict("this gig is closed already")
        if hidden == (self.hidden_at is not None):
            raise Conflict("this gig is hidden already" if hidden else "this gig is not hidden")
        self.hidden_at = now if hidden else None
        self._record("GigHidden" if hidden else "GigShown", {})

    def complete(self, by_user: uuid.UUID, now: datetime | None = None) -> None:
        if by_user != self.client_id:
            raise NotJobOwner()
        now = now or datetime.now(UTC)
        if self.status in {JobStatus.OPEN, JobStatus.FILLED} and now < self.starts_at:
            raise GigNotStarted("this gig hasn't started yet")
        self._complete(now)

    def auto_complete(self, now: datetime) -> bool:
        """Run by the sweep for a gig nobody marked as done. False = not due (any more)."""
        live = self.status in {JobStatus.OPEN, JobStatus.FILLED, JobStatus.IN_PROGRESS}
        over = max(self.ends_at, self.reopened_at or self.ends_at)
        if not live or self.filled_slots == 0 or now < over + AUTO_DONE_AFTER:
            return False
        self._complete(now)
        return True

    def _complete(self, now: datetime) -> None:
        if self.status in {JobStatus.OPEN, JobStatus.FILLED}:
            self._move(JobStatus.IN_PROGRESS)
        self._move(JobStatus.COMPLETED)
        self.completed_at = now
        completed_apps: list[str] = []
        freelancers: list[str] = []
        for app in self.applications.values():
            if app.status in SLOT_HOLDING:
                app._move(ApplicationStatus.COMPLETED)
                completed_apps.append(str(app.id))
                freelancers.append(str(app.freelancer_id))
            elif app.status is ApplicationStatus.PENDING:  # never hired: it only closes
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

    def _record(self, type_: str, payload: Mapping[str, object]) -> None:
        # client_id + title (additive, still v1) let consumers such as Notifications address
        # and phrase an alert without calling back into Jobs.
        base = {"job_id": str(self.id), "client_id": str(self.client_id), "title": self.title}
        self._events.append(DomainEvent(type_, self.id, {**base, **payload}))
