"""Help and disputes (redesign step 6.2; A2): a person opens a case, staff answer it.

* Who may open one: the gig's client, or a worker the client accepted on it. Jobs answers that
  (``GigParties``, composition root), so Safety never reads Jobs' tables.
* A case can also be about the account instead of a gig (A2: an appeal, the ID check, a payment,
  the account, the app). Anyone signed in may open one, a suspended person too: it is their way
  to say that we made a mistake.
* One running case per person per gig, or per kind when there is no gig. The same request again
  returns the same case.
* The case is private to the person who opened it. The other person only hears about it if
  staff write to them when deciding.
* Deciding moves no money and removes no no-show: refunds keep their own two-admin approval and
  no-shows their own void. The decision is the answer; those tools carry it out. One thing it can
  do itself (A6): count that the client didn't come, since only such a case can show it.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Protocol

from gigssy.modules.safety.domain.models import ACCOUNT_KINDS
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

if TYPE_CHECKING:
    from gigssy.modules.safety.application.safety import GigLabels

DAY = timedelta(hours=24)
MAX_CASES_PER_DAY = 5
MAX_MESSAGES_PER_DAY = 30  # per case, from the person
CLIENT_NO_SHOW_WINDOW = timedelta(days=30)
REVIEW_CLIENT_AFTER = 3  # so many in the window: into the reports queue, for a person to decide
WORKER_ONLY = {"unlock_refund", "not_paid"}  # only a worker pays an unlock or waits for pay
ERASED = "[deleted with the account]"


class TooManyDisputes(DomainError):
    code = "TOO_MANY_DISPUTES"
    http_status = 429


class DisputeOpen(DomainError):
    code = "DISPUTE_OPEN"
    http_status = 409


@dataclass(frozen=True)
class GigPeople:
    """Jobs' answer about one gig: whose it is, and which workers the client accepted on it."""

    client_id: uuid.UUID
    hired: frozenset[uuid.UUID]


GigParties = Callable[[uuid.UUID], GigPeople | None]


class DisputesStore(Protocol):
    def running(
        self, user_id: uuid.UUID, job_id: uuid.UUID | None, kind: str
    ) -> dict[str, Any] | None: ...
    def opened_since(self, user_id: uuid.UUID, since: datetime) -> int: ...
    def insert(
        self,
        dispute_id: uuid.UUID,
        opened_by: uuid.UUID,
        opened_as: str | None,
        against_id: uuid.UUID | None,
        job_id: uuid.UUID | None,
        kind: str,
        now: datetime,
    ) -> bool: ...
    def get(self, dispute_id: uuid.UUID, lock: bool = False) -> dict[str, Any] | None: ...
    def add_message(
        self,
        message_id: uuid.UUID,
        dispute_id: uuid.UUID,
        author: str,
        author_id: uuid.UUID,
        body: str,
        now: datetime,
    ) -> bool: ...
    def messages(self, dispute_id: uuid.UUID) -> list[dict[str, Any]]: ...
    def user_messages_since(self, dispute_id: uuid.UUID, since: datetime) -> int: ...
    def set_waiting(self, dispute_id: uuid.UUID, now: datetime) -> None: ...
    def set_open(self, dispute_id: uuid.UUID, now: datetime) -> None: ...
    def assign(self, dispute_id: uuid.UUID, staff_id: uuid.UUID, now: datetime) -> None: ...
    def resolve(
        self, dispute_id: uuid.UUID, outcome: str, staff_id: uuid.UUID, now: datetime
    ) -> None: ...
    def mine(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]: ...
    def queue(
        self,
        status: str,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        about: str | None = None,
    ) -> list[dict[str, Any]]: ...
    def cases_about_or_by(self, user_id: uuid.UUID, besides: uuid.UUID) -> int: ...


class DisputesUnitOfWork(Protocol):
    @property
    def disputes(self) -> DisputesStore: ...
    @property
    def strikes(self) -> Any: ...
    @property
    def safety(self) -> Any: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> DisputesUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], DisputesUnitOfWork]
Events = list[DomainEvent]
Rows = list[dict[str, Any]]  # a name of its own: MyDisputes has a method called list


def _other_person(
    gig: GigPeople, user_id: uuid.UUID, about: uuid.UUID | None
) -> tuple[str, uuid.UUID | None]:
    """(opened as, the other person). A client with several workers has to say which one."""
    if user_id != gig.client_id:
        if user_id not in gig.hired:
            raise Forbidden("only the client and accepted workers can open a case about this gig")
        return "worker", gig.client_id
    if about is not None:
        if about not in gig.hired:
            raise DomainError("that person wasn't accepted on this gig")
        return "client", about
    return "client", next(iter(gig.hired)) if len(gig.hired) == 1 else None


@dataclass
class MyDisputes:
    """What the app uses. Someone else's case answers 404: it isn't even confirmed to exist."""

    uow_factory: UowFactory
    clock: Clock
    gig_parties: GigParties
    gig_labels: GigLabels

    def open(
        self,
        user_id: uuid.UUID,
        job_id: uuid.UUID | None,
        kind: str,
        body: str,
        about: uuid.UUID | None,
    ) -> dict[str, Any]:
        opened_as, against = self._parties(user_id, job_id, kind, about)
        now = self.clock.now()
        dispute_id = new_id()
        with self.uow_factory() as uow:
            running = uow.disputes.running(user_id, job_id, kind)
            if running is None:
                if uow.disputes.opened_since(user_id, now - DAY) >= MAX_CASES_PER_DAY:
                    raise TooManyDisputes("too many new cases today; try again tomorrow")
                if uow.disputes.insert(dispute_id, user_id, opened_as, against, job_id, kind, now):
                    uow.disputes.add_message(new_id(), dispute_id, "user", user_id, body, now)
                    uow.commit()
                else:  # the same person won the race on another connection
                    running = uow.disputes.running(user_id, job_id, kind)
            if running is not None:
                first = uow.disputes.messages(running["dispute_id"])[:1]
                if running["kind"] != kind or not first or first[0]["body"] != body:
                    raise DisputeOpen("you already have an open case about this")
                dispute_id = running["dispute_id"]
        return self.get(user_id, dispute_id)

    def _parties(
        self, user_id: uuid.UUID, job_id: uuid.UUID | None, kind: str, about: uuid.UUID | None
    ) -> tuple[str | None, uuid.UUID | None]:
        """(opened as, the other person); both None for a case that isn't about a gig."""
        if (kind in ACCOUNT_KINDS) != (job_id is None):
            raise DomainError(
                "this kind of case needs a gig" if job_id is None else "this kind has no gig"
            )
        if job_id is None:
            if about is not None:
                raise DomainError("to tell us about a person, report them")
            return None, None
        gig = self.gig_parties(job_id)
        if gig is None:
            raise NotFound("job")
        opened_as, against = _other_person(gig, user_id, about)
        if opened_as == "client" and kind in WORKER_ONLY:
            raise DomainError("only the worker can open this kind of case")
        return opened_as, against

    def list(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        with self.uow_factory() as uow:
            return self._titles([_mine(d) for d in uow.disputes.mine(user_id, 50)])

    def get(self, user_id: uuid.UUID, dispute_id: uuid.UUID) -> dict[str, Any]:
        with self.uow_factory() as uow:
            d = uow.disputes.get(dispute_id)
            if d is None or d["opened_by"] != user_id:
                raise NotFound("case")
            messages = [
                # Which staff member wrote it is for the staff console only.
                {k: m[k] for k in ("message_id", "author", "body", "created_at")}
                for m in uow.disputes.messages(dispute_id)
            ]
        return self._titles([_mine(d)])[0] | {"messages": messages}

    def reply(
        self, user_id: uuid.UUID, dispute_id: uuid.UUID, message_id: uuid.UUID, body: str
    ) -> dict[str, Any]:
        now = self.clock.now()
        with self.uow_factory() as uow:
            d = uow.disputes.get(dispute_id, lock=True)
            if d is None or d["opened_by"] != user_id:
                raise NotFound("case")
            already = any(m["message_id"] == message_id for m in uow.disputes.messages(dispute_id))
            if not already:
                if d["status"] == "resolved":
                    raise Conflict("this case is closed")
                if uow.disputes.user_messages_since(dispute_id, now - DAY) >= MAX_MESSAGES_PER_DAY:
                    raise TooManyDisputes("too many messages today; try again tomorrow")
                if not uow.disputes.add_message(message_id, dispute_id, "user", user_id, body, now):
                    raise Conflict("this message id is already used")
                if d["status"] == "waiting":
                    uow.disputes.set_open(dispute_id, now)
                uow.commit()
        return self.get(user_id, dispute_id)

    def _titles(self, rows: Rows) -> Rows:
        return _with_titles(rows, self.gig_labels)


def _with_titles(rows: Rows, gig_labels: GigLabels) -> Rows:
    gigs = gig_labels([*{r["job_id"] for r in rows if r["job_id"]}])
    return [r | {"job_title": gigs.get(r["job_id"], (None, None))[0]} for r in rows]


def _mine(d: dict[str, Any]) -> dict[str, Any]:
    """The person's own view: no staff ids, and no name of who the case is about."""
    keys = ("dispute_id", "case_no", "job_id", "kind", "status", "outcome")
    return {k: d[k] for k in keys} | {
        "in_review": d["staff_replied"] or d["assigned_to"] is not None,
        "created_at": d["created_at"],
        "updated_at": d["updated_at"],
        "decided_at": d["decided_at"],
    }


@dataclass
class StaffDisputes:
    uow_factory: UowFactory
    clock: Clock
    gig_labels: GigLabels

    def queue(
        self,
        status: str,
        user_id: uuid.UUID | None = None,
        limit: int = 100,
        offset: int = 0,
        about: str | None = None,
    ) -> list[dict[str, Any]]:
        with self.uow_factory() as uow:
            rows = uow.disputes.queue(status, user_id, limit, offset, about)
        return _with_titles(rows, self.gig_labels)

    def get(self, dispute_id: uuid.UUID) -> dict[str, Any]:
        with self.uow_factory() as uow:
            d = uow.disputes.get(dispute_id)
            if d is None:
                raise NotFound("dispute")
            d["messages"] = uow.disputes.messages(dispute_id)
            d["opener_other_cases"] = uow.disputes.cases_about_or_by(d["opened_by"], dispute_id)
            d["against_other_cases"] = (
                uow.disputes.cases_about_or_by(d["against_id"], dispute_id)
                if d["against_id"]
                else 0
            )
        return _with_titles([d], self.gig_labels)[0]

    def assign(self, staff_id: uuid.UUID, dispute_id: uuid.UUID, ip: str | None) -> None:
        now = self.clock.now()
        with self.uow_factory() as uow:
            d = self._running(uow, staff_id, dispute_id)
            if d["assigned_to"] == staff_id:
                return  # a second tap
            uow.disputes.assign(dispute_id, staff_id, now)
            before = str(d["assigned_to"]) if d["assigned_to"] else None
            uow.audit.append(self._entry(staff_id, "assign", dispute_id, {"from": before}, ip))
            uow.commit()

    def ask(self, staff_id: uuid.UUID, dispute_id: uuid.UUID, body: str, ip: str | None) -> None:
        """A question or an update for the person. The case then waits for their answer."""
        now = self.clock.now()
        with self.uow_factory() as uow:
            d = self._running(uow, staff_id, dispute_id)
            uow.disputes.add_message(new_id(), dispute_id, "staff", staff_id, body, now)
            uow.disputes.set_waiting(dispute_id, now)
            uow.outbox.add([_event("DisputeReplied", d, body=body)])
            uow.audit.append(self._entry(staff_id, "reply", dispute_id, {"note": body}, ip))
            uow.commit()

    def resolve(
        self,
        staff_id: uuid.UUID,
        dispute_id: uuid.UUID,
        outcome: str,
        body: str,
        other_body: str | None,
        ip: str | None,
        client_no_show: bool = False,
    ) -> None:
        if outcome not in {"upheld", "rejected"}:
            raise DomainError("outcome must be upheld or rejected")
        now = self.clock.now()
        with self.uow_factory() as uow:
            d = self._running(uow, staff_id, dispute_id)
            if other_body and d["against_id"] is None:
                raise DomainError("this case names no other person to write to")
            if client_no_show and (outcome != "upheld" or d["opened_as"] != "worker"):
                raise DomainError("only when you agree with a worker's case about a gig")
            uow.disputes.add_message(new_id(), dispute_id, "staff", staff_id, body, now)
            uow.disputes.resolve(dispute_id, outcome, staff_id, now)
            events = [_event("DisputeDecided", d, body=body)]
            if other_body:
                events.append(
                    DomainEvent(
                        "DisputeNoticeSent",
                        dispute_id,
                        {
                            "user_id": str(d["against_id"]),
                            "job_id": str(d["job_id"]),
                            "body": other_body,
                        },
                    )
                )
            if client_no_show:
                events += self._count_client(uow, d, now)
            uow.outbox.add(events)
            uow.audit.append(
                self._entry(
                    staff_id,
                    "resolve",
                    dispute_id,
                    {
                        "outcome": outcome,
                        "note": body,
                        "told_other_person": other_body,
                        "client_no_show": client_no_show,
                    },
                    ip,
                )
            )
            uow.commit()

    @staticmethod
    def _count_client(uow: DisputesUnitOfWork, d: dict[str, Any], now: datetime) -> Events:
        """Once per gig, however many of its workers complain. Nothing is blocked by itself: the
        third in 30 days asks staff to look at the client."""
        client, job = d["against_id"], d["job_id"]
        if not uow.strikes.add_client(new_id(), client, job, d["dispute_id"]):
            return []
        count = uow.strikes.count_since(client, now - CLIENT_NO_SHOW_WINDOW, "client_no_show")
        if count >= REVIEW_CLIENT_AFTER:
            uow.safety.insert_report(
                new_id(),
                d["opened_by"],
                client,
                job,
                "no_show",
                f"Client no-show number {count} in 30 days, needs review",
            )
        payload = {"user_id": str(client), "job_id": str(job)}
        return [DomainEvent("ClientNoShowCounted", d["dispute_id"], payload)]

    @staticmethod
    def _running(
        uow: DisputesUnitOfWork, staff_id: uuid.UUID, dispute_id: uuid.UUID
    ) -> dict[str, Any]:
        """The locked row, or why it can't be handled: two admins never decide one case."""
        d = uow.disputes.get(dispute_id, lock=True)
        if d is None:
            raise NotFound("dispute")
        if staff_id in (d["opened_by"], d["against_id"]):
            raise Forbidden("you are part of this case; another admin has to handle it")
        if d["status"] == "resolved":
            raise Conflict("this case is already decided")
        return d

    @staticmethod
    def _entry(
        staff_id: uuid.UUID, what: str, dispute_id: uuid.UUID, data: dict[str, Any], ip: str | None
    ) -> AuditEntry:
        return AuditEntry(staff_id, "staff", f"dispute.{what}", "dispute", dispute_id, data, ip)


def _event(type_: str, d: dict[str, Any], body: str) -> DomainEvent:
    """To the person who opened the case; ``dispute_id`` lets the app open it from the inbox."""
    return DomainEvent(
        type_,
        d["dispute_id"],
        {
            "user_id": str(d["opened_by"]),
            "dispute_id": str(d["dispute_id"]),
            "case_no": str(d["case_no"]),
            "body": body,
        },
    )
