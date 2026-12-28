"""Who works in the staff console (redesign 6.3).

An admin can make somebody a reviewer, or stop it, in the console. The admin role is only
given and taken on the server (``python -m gigssy.staff_role``): a stolen admin session must
not be able to make more admins, or lock the real ones out.

A new role counts from the person's next access token, and a removed one stops with it: that
is at most 15 minutes, because roles are read from the database at every token refresh.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.identity.application.use_cases import UserRepository
from gigssy.modules.identity.domain.models import AccountStatus, UserAccount, UserRole
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import Conflict


class StaffUnitOfWork(Protocol):
    @property
    def users(self) -> UserRepository: ...
    @property
    def audit(self) -> AuditWriter: ...

    def __enter__(self) -> StaffUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


def change_staff_role(user: UserAccount, role: UserRole, on: bool) -> bool:
    """Apply it to the account; False = it already was so. An admin is a reviewer too."""
    if on and user.status is not AccountStatus.ACTIVE:
        raise Conflict("only an active account can get a staff role")
    before = set(user.roles)
    if on:
        user.roles |= {role, UserRole.REVIEWER}
    elif role is UserRole.ADMIN:
        user.roles -= {UserRole.ADMIN, UserRole.REVIEWER}
    else:
        user.roles -= {role}
    return user.roles != before


@dataclass
class SetReviewer:
    uow: StaffUnitOfWork

    def __call__(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, on: bool, reason: str, ip: str | None
    ) -> bool:
        with self.uow:
            user = self.uow.users.get(user_id)
            if UserRole.ADMIN in user.roles:
                raise Conflict("an admin's roles are only changed on the server")
            if not change_staff_role(user, UserRole.REVIEWER, on):
                return False
            self.uow.users.save(user)
            self.uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "staff.role_granted" if on else "staff.role_removed",
                    "user",
                    user_id,
                    {"roles": [UserRole.REVIEWER.value], "via": "console", "reason": reason},
                    ip,
                )
            )
            self.uow.commit()
            return True
