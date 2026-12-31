"""Phase 4d: DPDP right to erasure, Identity's side (doc 4 "Account deletion").

Identity OWNS the request: it opens it, lets the user undo it for 7 days, then starts the
saga by publishing ``AccountErasureDue``. Not while the account is held (A3): by an admin
(``holds.py``), or by a serious open report or a running case about the person.

Every module erases its own data from that event (module boundaries: nobody deletes another
module's rows) and reports a step; the request is 'completed' when all steps are in.
"""

from __future__ import annotations

import secrets
import uuid
from collections.abc import Callable, Collection
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal, Protocol

from gigssy.modules.identity.domain.models import AccountStatus
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, new_id

UNDO_WINDOW = timedelta(days=7)

# Safety's answer: who of these has an open serious report or a running case about them.
EvidenceLookup = Callable[[Collection[uuid.UUID]], dict[uuid.UUID, Literal["report", "case"]]]


class DeletionsStore(Protocol):
    def open_for(self, user_id: uuid.UUID) -> dict[str, Any] | None: ...
    def create(self, request_id: uuid.UUID, user_id: uuid.UUID, erase_after: datetime) -> None: ...
    def cancel(self, request_id: uuid.UUID) -> None: ...
    def due_users(self, now: datetime) -> list[uuid.UUID]: ...
    def claim_due(
        self, now: datetime, limit: int, held: Collection[uuid.UUID]
    ) -> list[dict[str, Any]]: ...
    def mark_step(
        self, request_id: uuid.UUID, step: str, at: datetime, all_steps: list[str]
    ) -> str: ...
    def admin_list(self, status: str | None, limit: int, offset: int) -> list[dict[str, Any]]: ...
    def wipe_satellites(self, user_id: uuid.UUID, at: datetime) -> None: ...
    def export(self, user_id: uuid.UUID) -> dict[str, Any]: ...


class DeletionUnitOfWork(Protocol):
    @property
    def users(self) -> Any: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def deletions(self) -> DeletionsStore: ...
    def __enter__(self) -> DeletionUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


@dataclass(frozen=True)
class DeletionView:
    request_id: uuid.UUID
    status: str
    erase_after: datetime


@dataclass
class AccountDeletion:
    uow: DeletionUnitOfWork
    clock: Clock
    is_suspended: Callable[[uuid.UUID], bool] | None = None  # Safety, via the composition root
    evidence_about: EvidenceLookup | None = None  # Safety again

    def _evidence(self, user_ids: Collection[uuid.UUID]) -> dict[uuid.UUID, Any]:
        assert self.evidence_about is not None
        return self.evidence_about(user_ids) if user_ids else {}

    def request(self, user_id: uuid.UUID) -> DeletionView:
        now = self.clock.now()
        with self.uow:
            user = self.uow.users.get(user_id)
            open_ = self.uow.deletions.open_for(user_id)
            if open_ is not None:  # asking twice returns the same request
                return DeletionView(open_["id"], open_["status"], open_["erase_after"])
            user.request_deletion(now)
            request_id = new_id()
            self.uow.deletions.create(request_id, user_id, now + UNDO_WINDOW)
            self.uow.users.save(user)
            self.uow.outbox.add(user.pull_events())
            self.uow.commit()
            return DeletionView(request_id, "requested", now + UNDO_WINDOW)

    def cancel(self, user_id: uuid.UUID) -> None:
        with self.uow:
            open_ = self.uow.deletions.open_for(user_id)
            if open_ is None or open_["status"] != "requested":
                raise Conflict("there is no deletion you can still cancel")
            user = self.uow.users.get(user_id)
            # Asked AFTER loading the user: a suspension handled in between changes the user's
            # version, so the save below fails with 409 instead of overwriting it.
            assert self.is_suspended is not None
            user.cancel_deletion(self.is_suspended(user_id))
            self.uow.deletions.cancel(open_["id"])
            self.uow.users.save(user)
            self.uow.commit()

    def start_due(self) -> int:
        """Worker: undo window over -> publish AccountErasureDue for each due request that
        nothing holds. A held one is looked at again on every run, so it goes on by itself."""
        now = self.clock.now()
        with self.uow:
            held = self._evidence(self.uow.deletions.due_users(now))
            due = self.uow.deletions.claim_due(now, 50, held.keys())
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "AccountErasureDue",
                        d["id"],
                        {"request_id": str(d["id"]), "user_id": str(d["user_id"])},
                    )
                    for d in due
                ]
            )
            self.uow.commit()
            return len(due)

    def erase_identity(self, user_id: uuid.UUID) -> None:
        """Identity's step: "Deleted user", phone wiped + hash randomised (the same number can
        sign up again as a NEW account), bio/avatar/skills cleared, devices and sessions gone."""
        with self.uow:
            user = self.uow.users.get(user_id)
            if user.status is not AccountStatus.DELETED:
                user.anonymise(secrets.token_bytes(32))
                self.uow.users.save(user)
            self.uow.deletions.wipe_satellites(user_id, self.clock.now())
            self.uow.commit()

    def mark_step(self, request_id: uuid.UUID, step: str, all_steps: list[str]) -> str:
        with self.uow:
            status = self.uow.deletions.mark_step(request_id, step, self.clock.now(), all_steps)
            self.uow.commit()
            return status

    def admin_list(self, status: str | None, limit: int, offset: int = 0) -> list[dict[str, Any]]:
        """``held_for``: what keeps a waiting request from starting; null = nothing."""
        with self.uow:
            rows = self.uow.deletions.admin_list(status, limit, offset)
        evidence = self._evidence([r["user_id"] for r in rows if r["status"] == "requested"])
        return [
            r
            | {
                "held_for": None
                if r["status"] != "requested"
                else "hold"
                if r["hold_until"]
                else evidence.get(r["user_id"])
            }
            for r in rows
        ]

    def export(self, user_id: uuid.UUID) -> dict[str, Any]:
        with self.uow:
            return self.uow.deletions.export(user_id)
