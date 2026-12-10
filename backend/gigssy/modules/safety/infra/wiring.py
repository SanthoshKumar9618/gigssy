"""Composition root for Safety (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.safety.application.safety import (
    ApplyBans,
    Blocks,
    ExpireSuspensions,
    FileReport,
    NoShowDisputes,
    NoShowPolicy,
    StaffSafety,
)
from gigssy.modules.safety.infra.postgres import SqlSafetyUoW
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock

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

    def apply_bans(self) -> ApplyBans:
        return ApplyBans(self._uow, self.clock)

    def no_shows(self) -> NoShowDisputes:
        return NoShowDisputes(self._uow, self.clock)

    def on_no_show_recorded(self, event: DomainEvent) -> None:
        NoShowPolicy(self._uow, self.clock)(event)

    # -- public answers for other modules (wired in the composition root)
    def apply_banned(self, user_id: uuid.UUID) -> bool:
        return self.apply_bans().banned(user_id)

    def blocked_between(self, a: uuid.UUID, b: uuid.UUID) -> bool:
        with self._uow() as uow:
            return uow.safety.blocked_between(a, b)

    def hidden_from(self, user_id: uuid.UUID) -> frozenset[uuid.UUID]:
        """People this user must not see (blocked in either direction). Other modules get this
        as a function from the composition root; they never read ``safety.blocks`` themselves."""
        with self._uow() as uow:
            return frozenset(uow.safety.blocked_either_way(user_id))

    # -- DPDP (Phase 4d)
    def has_open_report_against(self, user_id: uuid.UUID) -> bool:
        from sqlalchemy import text

        with self.session_factory() as s:
            return bool(
                s.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM safety.reports "
                        "WHERE reported_user_id = :u AND status = 'open')"
                    ),
                    {"u": user_id},
                ).scalar_one()
            )

    def erase_user(self, user_id: uuid.UUID) -> None:
        """Blocks (both directions) deleted. Reports, strikes and suspensions stay: they're
        safety records about conduct, kept against the now-anonymous id (doc 4)."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text("DELETE FROM safety.blocks WHERE blocker_id = :u OR blocked_id = :u"),
                {"u": user_id},
            )

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        """Reports THEY filed (not reports about them: that would expose the reporters)."""
        from sqlalchemy import text

        with self.session_factory() as s:
            filed = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT reason, details, status, created_at FROM safety.reports "
                        "WHERE reporter_id = :u ORDER BY created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
            blocks = [
                dict(r)
                for r in s.execute(
                    text("SELECT blocked_id, created_at FROM safety.blocks WHERE blocker_id = :u"),
                    {"u": user_id},
                ).mappings()
            ]
        return {"reports_filed": filed, "blocks": blocks}


def build_safety(session_factory: sessionmaker[Session]) -> SafetyServices:
    return SafetyServices(session_factory)
