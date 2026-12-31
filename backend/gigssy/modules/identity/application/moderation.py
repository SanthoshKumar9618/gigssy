"""Staff remove an offensive photo, name or bio without suspending the account (A7).

The removed text isn't copied anywhere: the audit entry says which parts, who and why.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any, Protocol

from gigssy.modules.identity.application.use_cases import AvatarFiles
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import Forbidden


class ModerationUnitOfWork(Protocol):
    @property
    def users(self) -> Any: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> ModerationUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


@dataclass
class RemoveProfileParts:
    uow: ModerationUnitOfWork
    files: AvatarFiles

    def __call__(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, parts: set[str], reason: str, ip: str | None
    ) -> None:
        if staff_id == user_id:
            raise Forbidden("you can't decide about your own account")
        with self.uow as uow:
            user = uow.users.get(user_id)
            photo = user.clear_profile(parts)
            uow.users.save(user)
            uow.outbox.add(user.pull_events())
            data = {"parts": sorted(parts), "reason": reason}
            uow.audit.append(
                AuditEntry(staff_id, "staff", "user.profile_remove", "user", user_id, data, ip)
            )
            uow.commit()
        if photo is not None:
            self.files.discard(photo)  # after commit: never delete a photo still in use
