"""Composition root for Safety (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.safety.application.safety import (
    Blocks,
    ExpireSuspensions,
    FileReport,
    StaffSafety,
)
from gigssy.modules.safety.infra.postgres import SqlSafetyUoW
from gigssy.shared.kernel import Clock, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass
class SafetyServices:
    session_factory: sessionmaker[Session]
    clock: Clock = field(default_factory=SystemClock)

    def _uow(self) -> SqlSafetyUoW:
        return SqlSafetyUoW(self.session_factory)

    def report(self) -> FileReport:
        return FileReport(self._uow, self.clock)

    def blocks(self) -> Blocks:
        return Blocks(self._uow)

    def staff(self) -> StaffSafety:
        return StaffSafety(self._uow, self.clock)

    def expire_suspensions(self) -> ExpireSuspensions:
        return ExpireSuspensions(self._uow, self.clock)

    # -- public answers for other modules (wired in the composition root)
    def blocked_between(self, a: uuid.UUID, b: uuid.UUID) -> bool:
        with self._uow() as uow:
            return uow.safety.blocked_between(a, b)


def build_safety(session_factory: sessionmaker[Session]) -> SafetyServices:
    return SafetyServices(session_factory)
