"""Legal holds (A3): staff keep an account from being erased while something is looked into.

* Always with a reason and an end (at most 180 days): keeping someone's data against their wish
  is the exception. Still needed later? Place another one.
* The admin who placed a hold can't release it: two people decide, as with refunds. It ends on
  its last day by itself.
* The person isn't told by the app. The admin pages show it.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.identity.application.deletion import DeletionsStore
from gigssy.modules.identity.domain.models import AccountStatus
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import Clock, Conflict, Forbidden, NotFound, new_id

MAX_HOLD_DAYS = 180


class HoldsStore(Protocol):
    def add(
        self,
        hold_id: uuid.UUID,
        user_id: uuid.UUID,
        reason: str,
        by: uuid.UUID,
        at: datetime,
        until: datetime,
    ) -> None: ...
    def get_for_update(self, hold_id: uuid.UUID) -> dict[str, Any] | None: ...
    def release(self, hold_id: uuid.UUID, by: uuid.UUID, at: datetime, note: str) -> None: ...
    def of(self, user_id: uuid.UUID, now: datetime) -> list[dict[str, Any]]: ...


class HoldsUnitOfWork(Protocol):
    @property
    def users(self) -> Any: ...
    @property
    def deletions(self) -> DeletionsStore: ...
    @property
    def holds(self) -> HoldsStore: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> HoldsUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


@dataclass
class LegalHolds:
    uow: HoldsUnitOfWork
    clock: Clock

    def place(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, reason: str, days: int, ip: str | None
    ) -> uuid.UUID:
        if staff_id == user_id:
            raise Forbidden("you can't decide about your own account")
        now = self.clock.now()
        until = now + timedelta(days=days)
        with self.uow as uow:
            user = uow.users.get(user_id)
            # Locks the request: the worker can't start erasing between this check and the insert.
            request = uow.deletions.open_for(user_id)
            if user.status is AccountStatus.DELETED or (
                request is not None and request["status"] == "in_progress"
            ):
                raise Conflict("this account is already erased or being erased")
            hold_id = new_id()
            uow.holds.add(hold_id, user_id, reason, staff_id, now, until)
            data = {"hold_id": str(hold_id), "reason": reason, "until": until.isoformat()}
            uow.audit.append(AuditEntry(staff_id, "staff", "user.hold", "user", user_id, data, ip))
            uow.commit()
        return hold_id

    def release(self, staff_id: uuid.UUID, hold_id: uuid.UUID, note: str, ip: str | None) -> None:
        now = self.clock.now()
        with self.uow as uow:
            hold = uow.holds.get_for_update(hold_id)
            if hold is None:
                raise NotFound("hold")
            if staff_id == hold["user_id"]:
                raise Forbidden("you can't decide about your own account")
            if hold["released_at"] is not None or hold["until"] <= now:
                raise Conflict("this hold has already ended")
            if staff_id == hold["placed_by"]:
                raise Forbidden("another admin has to release a hold you placed")
            uow.holds.release(hold_id, staff_id, now, note)
            data = {"hold_id": str(hold_id), "note": note}
            uow.audit.append(
                AuditEntry(
                    staff_id, "staff", "user.hold_release", "user", hold["user_id"], data, ip
                )
            )
            uow.commit()

    def of(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        with self.uow as uow:
            uow.users.get(user_id)  # 404 for an unknown person
            return uow.holds.of(user_id, self.clock.now())
