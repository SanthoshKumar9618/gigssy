"""Phase 4a: reports, blocks, suspensions on Postgres (doc 6 BR-20, doc 10 Phase 4 admin).

* ``FileReport``: one open report per reporter+target per 24 h (repeat = same report), at most
  10 reports a day per reporter (abuse guard). BR-20: when 3 DIFFERENT people report someone
  within 24 h, they're hidden automatically (an 'auto' suspension) until an admin reviews.
* Blocks: either direction stops applying and chatting between the two.
* Suspensions: Safety decides, Identity applies (``UserSuspended`` / ``UserReinstated`` events
  set the account status; Jobs already refuses suspended users). A user is reinstated only
  when their LAST active suspension ends.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.safety.domain.models import ReportReason
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Forbidden,
    NotFound,
    new_id,
)

AUTO_HIDE_REPORTERS = 3  # BR-20
WINDOW = timedelta(hours=24)
MAX_REPORTS_PER_DAY = 10


class TooManyReports(DomainError):
    code = "TOO_MANY_REPORTS"
    http_status = 429


class SafetyStore(Protocol):
    def open_report_by(
        self, reporter_id: uuid.UUID, target_id: uuid.UUID, since: datetime
    ) -> Any: ...
    def reports_filed_by(self, reporter_id: uuid.UUID, since: datetime) -> int: ...
    def distinct_reporters_against(self, target_id: uuid.UUID, since: datetime) -> int: ...
    def insert_report(
        self,
        report_id: uuid.UUID,
        reporter_id: uuid.UUID,
        target_id: uuid.UUID,
        job_id: uuid.UUID | None,
        reason: str,
        details: str | None,
    ) -> Any: ...
    def report_for_update(self, report_id: uuid.UUID) -> Any: ...
    def resolve_report(
        self, report_id: uuid.UUID, status: str, staff_id: uuid.UUID, at: datetime
    ) -> None: ...
    def add_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> None: ...
    def remove_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> bool: ...
    def blocks_of(self, blocker_id: uuid.UUID) -> list[dict[str, Any]]: ...
    def blocked_between(self, a: uuid.UUID, b: uuid.UUID) -> bool: ...
    def blocked_either_way(self, user_id: uuid.UUID) -> set[uuid.UUID]: ...
    def dismiss_signal(
        self, kind: str, user_id: uuid.UUID, note: str, by: uuid.UUID, at: datetime
    ) -> bool: ...
    def insert_suspension(
        self,
        suspension_id: uuid.UUID,
        user_id: uuid.UUID,
        reason: str,
        source: str,
        created_by: uuid.UUID | None,
        ends_at: datetime | None,
    ) -> bool: ...
    def active_suspensions(self, user_id: uuid.UUID, now: datetime) -> list[Any]: ...
    def lift(self, suspension_id: uuid.UUID, at: datetime, by: uuid.UUID | None) -> None: ...
    def expired_unlifted(self, now: datetime, limit: int) -> list[Any]: ...
    def suspensions_of(self, user_id: uuid.UUID) -> list[dict[str, Any]]: ...
    def reports(
        self,
        status: str,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        now: datetime,
        since_24h: datetime,
    ) -> list[dict[str, Any]]: ...


class StrikesStore(Protocol):
    def add(
        self, strike_id: uuid.UUID, user_id: uuid.UUID, job_id: uuid.UUID, application_id: uuid.UUID
    ) -> bool: ...
    def count_since(self, user_id: uuid.UUID, since: datetime, kind: str = ...) -> int: ...
    def ban(self, ban_id: uuid.UUID, user_id: uuid.UUID, reason: str, until: datetime) -> None: ...
    def active_ban_until(self, user_id: uuid.UUID, now: datetime) -> datetime | None: ...
    def lift_bans(self, user_id: uuid.UUID, at: datetime, by: uuid.UUID) -> int: ...
    def get_for_update(self, strike_id: uuid.UUID) -> dict[str, Any] | None: ...
    def void(self, strike_id: uuid.UUID, at: datetime, by: uuid.UUID, note: str) -> None: ...
    def admin_list(
        self,
        voided: bool,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        now: datetime,
        since: datetime,
    ) -> list[dict[str, Any]]: ...


class SafetyUnitOfWork(Protocol):
    @property
    def safety(self) -> SafetyStore: ...
    @property
    def strikes(self) -> StrikesStore: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> SafetyUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], SafetyUnitOfWork]


def _event(type_: str, aggregate: uuid.UUID, **payload: object) -> DomainEvent:
    return DomainEvent(
        type_, aggregate, {k: str(v) if v is not None else "" for k, v in payload.items()}
    )


def _suspend(
    uow: SafetyUnitOfWork,
    user_id: uuid.UUID,
    reason: str,
    source: str,
    by: uuid.UUID | None,
    ends_at: datetime | None,
) -> uuid.UUID | None:
    sid = new_id()
    if not uow.safety.insert_suspension(sid, user_id, reason, source, by, ends_at):
        return None
    uow.outbox.add(
        [
            _event(
                "UserSuspended",
                user_id,  # like UserReinstated: the relay keeps one person's events in order
                user_id=user_id,
                suspension_id=sid,
                reason=reason,
                source=source,
                ends_at=ends_at.isoformat() if ends_at else None,
            )
        ]
    )
    return sid


def _lift(uow: SafetyUnitOfWork, susp: Any, now: datetime, by: uuid.UUID | None) -> bool:
    """Lift one suspension; reinstate the account only if no other one is still active."""
    uow.safety.lift(susp.id, now, by)
    still = [s for s in uow.safety.active_suspensions(susp.user_id, now) if s.id != susp.id]
    if still:
        return False
    uow.outbox.add([_event("UserReinstated", susp.user_id, user_id=susp.user_id)])
    return True


def _staff_suspend(
    uow: SafetyUnitOfWork,
    user_id: uuid.UUID,
    reason: str,
    staff_id: uuid.UUID,
    now: datetime,
    duration_days: int | None,
) -> uuid.UUID:
    """A staff decision replaces the BR-20 auto hide, which only lasts "until an admin reviews".
    The hide has no end date: left active, it would keep a "7 days" suspension going forever."""
    if user_id == staff_id:  # it takes their staff access: nobody might be left to undo it
        raise Conflict("you can't suspend your own account")
    ends = now + timedelta(days=duration_days) if duration_days else None
    sid = _suspend(uow, user_id, reason, "staff", staff_id, ends)
    assert sid is not None  # staff suspensions have no uniqueness limit
    for s in uow.safety.active_suspensions(user_id, now):
        if s.source == "auto":
            uow.safety.lift(s.id, now, staff_id)
    return sid


# ---------------------------------------------------------------- users
@dataclass(frozen=True)
class ReportView:
    report_id: uuid.UUID
    status: str
    auto_hidden: bool = False  # this report tipped BR-20


@dataclass
class FileReport:
    uow_factory: UowFactory
    clock: Clock

    def __call__(
        self,
        reporter_id: uuid.UUID,
        target_id: uuid.UUID,
        reason: str,
        job_id: uuid.UUID | None,
        details: str | None,
    ) -> ReportView:
        if reporter_id == target_id:
            raise DomainError("you can't report yourself")
        ReportReason(reason)  # unknown reason -> ValueError -> 422 at the router
        now = self.clock.now()
        since = now - WINDOW
        with self.uow_factory() as uow:
            same = uow.safety.open_report_by(reporter_id, target_id, since)
            if same is not None:
                return ReportView(same.id, same.status)  # repeat tap: one report, one vote
            if uow.safety.reports_filed_by(reporter_id, since) >= MAX_REPORTS_PER_DAY:
                raise TooManyReports("report limit reached for today")
            report = uow.safety.insert_report(
                new_id(), reporter_id, target_id, job_id, reason, details
            )
            uow.outbox.add(
                [
                    _event(
                        "UserReported",
                        report.id,
                        report_id=report.id,
                        reported_user_id=target_id,
                        reason=reason,
                    )
                ]
            )
            hidden = False
            if uow.safety.distinct_reporters_against(target_id, since) >= AUTO_HIDE_REPORTERS:
                hidden = (
                    _suspend(
                        uow,
                        target_id,
                        "auto: reported by 3 people in 24 h (BR-20), pending review",
                        "auto",
                        None,
                        None,
                    )
                    is not None
                )
            uow.commit()
            return ReportView(report.id, report.status, hidden)


@dataclass
class Blocks:
    uow_factory: UowFactory

    def block(self, user_id: uuid.UUID, target_id: uuid.UUID) -> None:
        if user_id == target_id:
            raise DomainError("you can't block yourself")
        with self.uow_factory() as uow:
            uow.safety.add_block(user_id, target_id)
            uow.commit()

    def unblock(self, user_id: uuid.UUID, target_id: uuid.UUID) -> None:
        with self.uow_factory() as uow:
            if not uow.safety.remove_block(user_id, target_id):
                raise NotFound("block")
            uow.commit()

    def list(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        with self.uow_factory() as uow:
            return uow.safety.blocks_of(user_id)


# ---------------------------------------------------------------- staff
@dataclass(frozen=True)
class ChatLine:
    message_id: uuid.UUID
    sender_id: uuid.UUID | None  # None = the system, or an erased account
    system: bool
    body: str
    created_at: datetime


# Chat's answer: the newest messages (oldest first) two people wrote on one gig, and if there
# are older ones.
GigChat = Callable[[uuid.UUID, uuid.UUID, uuid.UUID], tuple[list[ChatLine], bool]]


@dataclass
class ReadReportedChat:
    """An admin reads the chat of ONE report: that gig, those two people, nothing else. Private
    talk, so every look is in the audit log before the words are shown (A3)."""

    uow_factory: UowFactory
    gig_chat: GigChat

    def __call__(self, staff_id: uuid.UUID, report_id: uuid.UUID, ip: str | None) -> dict[str, Any]:
        with self.uow_factory() as uow:
            r = uow.safety.report_for_update(report_id)
            if r is None:
                raise NotFound("report")
            if staff_id in (r.reporter_id, r.reported_user_id):
                raise Forbidden("you are part of this report")
            if r.job_id is None:
                raise DomainError("this report isn't about a gig, so it has no chat")
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "report.chat_view",
                    "report",
                    report_id,
                    {"job_id": str(r.job_id), "reported_user_id": str(r.reported_user_id)},
                    ip,
                )
            )
            uow.commit()
        lines, older = self.gig_chat(r.job_id, r.reporter_id, r.reported_user_id)
        who = {r.reporter_id: "reporter", r.reported_user_id: "reported"}
        return {
            "messages": [
                {
                    "message_id": m.message_id,
                    "sender": "system"
                    if m.system
                    else who.get(m.sender_id, "deleted")
                    if m.sender_id
                    else "deleted",
                    "body": m.body,
                    "created_at": m.created_at,
                }
                for m in lines
            ],
            "older_left_out": older,
        }


@dataclass(frozen=True)
class Resolution:
    status: str
    # Dismiss and warn don't lift a hide or suspension: staff must decide that separately.
    user_suspended: bool


@dataclass
class StaffSafety:
    uow_factory: UowFactory
    clock: Clock

    def reports(
        self,
        limit: int,
        status: str = "open",
        user_id: uuid.UUID | None = None,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        now = self.clock.now()
        with self.uow_factory() as uow:
            return uow.safety.reports(status, user_id, limit, offset, now, now - WINDOW)

    def resolve(
        self,
        staff_id: uuid.UUID,
        report_id: uuid.UUID,
        action: str,
        note: str,
        duration_days: int | None,
        ip: str | None,
    ) -> Resolution:
        """dismiss | warn | suspend. Warn and suspend count as 'actioned'."""
        if action not in {"dismiss", "warn", "suspend"}:
            raise DomainError("action must be dismiss, warn or suspend")
        now = self.clock.now()
        with self.uow_factory() as uow:
            r = uow.safety.report_for_update(report_id)
            if r is None:
                raise NotFound("report")
            if r.status != "open":
                raise Conflict(f"report already {r.status}")
            status = "dismissed" if action == "dismiss" else "actioned"
            uow.safety.resolve_report(report_id, status, staff_id, now)
            if action == "warn":
                uow.outbox.add(
                    [_event("UserWarned", report_id, user_id=r.reported_user_id, reason=r.reason)]
                )
            elif action == "suspend":
                _staff_suspend(
                    uow,
                    r.reported_user_id,
                    f"report {r.reason}: {note}",
                    staff_id,
                    now,
                    duration_days,
                )
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    f"report.{action}",
                    "report",
                    report_id,
                    {"note": note, "reported_user_id": str(r.reported_user_id)},
                    ip,
                )
            )
            suspended = bool(uow.safety.active_suspensions(r.reported_user_id, now))
            uow.commit()
            return Resolution(status, suspended)

    def suspend(
        self,
        staff_id: uuid.UUID,
        user_id: uuid.UUID,
        reason: str,
        duration_days: int | None,
        ip: str | None,
    ) -> uuid.UUID:
        now = self.clock.now()
        with self.uow_factory() as uow:
            sid = _staff_suspend(uow, user_id, reason, staff_id, now, duration_days)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "user.suspend",
                    "user",
                    user_id,
                    {"reason": reason, "duration_days": duration_days},
                    ip,
                )
            )
            uow.commit()
            return sid

    def lift_all(self, staff_id: uuid.UUID, user_id: uuid.UUID, note: str, ip: str | None) -> int:
        """Admin reinstates a user: lifts every active suspension (auto hides included)."""
        now = self.clock.now()
        with self.uow_factory() as uow:
            active = uow.safety.active_suspensions(user_id, now)
            if not active:
                raise Conflict("this user has no active suspension")
            for s in active:
                uow.safety.lift(s.id, now, staff_id)
            uow.outbox.add([_event("UserReinstated", user_id, user_id=user_id)])
            uow.audit.append(
                AuditEntry(staff_id, "staff", "user.unsuspend", "user", user_id, {"note": note}, ip)
            )
            uow.commit()
            return len(active)

    def history(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        with self.uow_factory() as uow:
            return uow.safety.suspensions_of(user_id)


@dataclass
class ExpireSuspensions:
    """Worker, every 5 minutes: close timed suspensions whose end has passed."""

    uow_factory: UowFactory
    clock: Clock

    def __call__(self) -> int:
        now = self.clock.now()
        done = 0
        with self.uow_factory() as uow:
            for s in uow.safety.expired_unlifted(now, 200):
                _lift(uow, s, now, None)
                done += 1
            uow.commit()
        return done


@dataclass
class DismissSignal:
    """A fraud signal (the Admin module works them out) that staff looked at and found harmless.
    It shows again when something new happens to that person after this moment."""

    uow_factory: UowFactory
    clock: Clock

    def __call__(
        self, staff_id: uuid.UUID, kind: str, user_id: uuid.UUID, note: str, ip: str | None
    ) -> None:
        if staff_id == user_id:
            raise Forbidden("this signal is about you; another admin has to look at it")
        with self.uow_factory() as uow:
            if not uow.safety.dismiss_signal(kind, user_id, note, staff_id, self.clock.now()):
                raise NotFound("user")
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "signal.dismiss",
                    "user",
                    user_id,
                    {"signal": kind, "note": note},
                    ip,
                )
            )
            uow.commit()


# ---------------------------------------------------------------- BR-15 no-shows
NO_SHOW_WINDOW = timedelta(days=30)
BAN_AFTER = 2  # two no-shows in 30 days -> 7-day apply ban
REVIEW_AFTER = 3  # three -> human review
BAN_LENGTH = timedelta(days=7)


@dataclass
class NoShowPolicy:
    """NoShowRecorded (Jobs) -> strike; 2 in 30 days -> apply ban; 3 -> admin review.
    Idempotent: one strike per application (UNIQUE), so a redelivered event changes nothing."""

    uow_factory: UowFactory
    clock: Clock

    def __call__(self, event: DomainEvent) -> str:
        p = event.payload
        user_id = uuid.UUID(str(p["freelancer_id"]))
        app_id = uuid.UUID(str(p["application_id"]))
        job_id = uuid.UUID(str(p["job_id"]))
        now = self.clock.now()
        with self.uow_factory() as uow:
            if not uow.strikes.add(new_id(), user_id, job_id, app_id):
                return "duplicate"
            count = uow.strikes.count_since(user_id, now - NO_SHOW_WINDOW)
            outcome = "strike"
            if count == BAN_AFTER:
                until = now + BAN_LENGTH
                uow.strikes.ban(new_id(), user_id, "BR-15: 2 no-shows in 30 days", until)
                uow.outbox.add(
                    [_event("ApplyBanned", user_id, user_id=user_id, until=until.isoformat())]
                )
                outcome = "banned"
            elif count >= REVIEW_AFTER and p.get("client_id"):
                # Into the staff reports queue, filed in the name of the client who saw it.
                uow.safety.insert_report(
                    new_id(),
                    uuid.UUID(str(p["client_id"])),
                    user_id,
                    job_id,
                    "no_show",
                    f"BR-15: no-show number {count} in 30 days, needs review",
                )
                outcome = "review"
            uow.commit()
            return outcome


@dataclass
class ApplyBans:
    uow_factory: UowFactory
    clock: Clock

    def banned(self, user_id: uuid.UUID) -> bool:
        with self.uow_factory() as uow:
            return uow.strikes.active_ban_until(user_id, self.clock.now()) is not None

    def lift(self, staff_id: uuid.UUID, user_id: uuid.UUID, note: str, ip: str | None) -> int:
        now = self.clock.now()
        with self.uow_factory() as uow:
            lifted = uow.strikes.lift_bans(user_id, now, staff_id)
            if not lifted:
                raise Conflict("this user has no active apply ban")
            uow.audit.append(
                AuditEntry(
                    staff_id, "staff", "user.lift_apply_ban", "user", user_id, {"note": note}, ip
                )
            )
            uow.commit()
            return lifted


@dataclass
class VoidResult:
    user_id: uuid.UUID
    strikes_30d: int
    ban_lifted: bool


# Answered by Jobs (composition root): job id -> (title, client's name or None).
GigLabels = Callable[[list[uuid.UUID]], dict[uuid.UUID, tuple[str, str | None]]]


@dataclass
class NoShowDisputes:
    """F4.7: staff review no-shows and void one the worker disputes successfully.

    Voiding never deletes the strike (history + the UNIQUE guard stay). If the worker no
    longer has 2 counted no-shows in 30 days, their BR-15 apply ban ends at once. The job's
    application keeps its ``no_show`` status: that is what the client reported; only the
    penalty is withdrawn."""

    uow_factory: UowFactory
    clock: Clock
    gig_labels: GigLabels | None = None

    def list(
        self,
        voided: bool = False,
        user_id: uuid.UUID | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        now = self.clock.now()
        with self.uow_factory() as uow:
            rows = uow.strikes.admin_list(voided, user_id, limit, offset, now, now - NO_SHOW_WINDOW)
        gigs = self.gig_labels([*{r["job_id"] for r in rows}]) if self.gig_labels else {}
        for r in rows:
            r["job_title"], r["client_name"] = gigs.get(r["job_id"], (None, None))
        return rows

    def void(
        self, staff_id: uuid.UUID, strike_id: uuid.UUID, note: str, ip: str | None
    ) -> VoidResult:
        now = self.clock.now()
        with self.uow_factory() as uow:
            strike = uow.strikes.get_for_update(strike_id)
            if strike is None:
                raise NotFound("no-show")
            if strike["voided_at"] is not None:
                raise Conflict("this no-show was already voided")
            user_id = uuid.UUID(str(strike["user_id"]))
            uow.strikes.void(strike_id, now, staff_id, note)
            kind = str(strike["kind"])
            count = uow.strikes.count_since(user_id, now - NO_SHOW_WINDOW, kind)
            ban_lifted = False
            # Only a worker's no-shows pause applying; a client's never did (A6).
            may_lift = kind == "no_show" and count < BAN_AFTER
            if may_lift and uow.strikes.active_ban_until(user_id, now) is not None:
                ban_lifted = uow.strikes.lift_bans(user_id, now, staff_id) > 0
            uow.outbox.add(
                [
                    _event(
                        "NoShowVoided",
                        user_id,
                        user_id=user_id,
                        job_id=strike["job_id"],
                        ban_lifted="yes" if ban_lifted else "",
                    )
                ]
            )
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "no_show.void",
                    "user",
                    user_id,
                    {
                        "note": note,
                        "strike_id": str(strike_id),
                        "kind": kind,
                        "job_id": str(strike["job_id"]),
                        "ban_lifted": ban_lifted,
                    },
                    ip,
                )
            )
            uow.commit()
            return VoidResult(user_id, count, ban_lifted)
