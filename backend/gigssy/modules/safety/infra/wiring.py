"""Composition root for Safety (doc 5, DIP)."""

from __future__ import annotations

import uuid
from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Literal

from gigssy.modules.safety.application.disputes import (
    ERASED,
    GigParties,
    MyDisputes,
    StaffDisputes,
)
from gigssy.modules.safety.application.safety import (
    ApplyBans,
    Blocks,
    DismissSignal,
    ExpireSuspensions,
    FileReport,
    GigChat,
    GigLabels,
    NoShowDisputes,
    NoShowPolicy,
    ReadReportedChat,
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
    gig_labels: GigLabels | None = None  # Jobs' answer (composition root), for the staff list
    gig_parties: GigParties | None = None  # Jobs' answer: who may open a case about a gig
    gig_chat: GigChat | None = None  # Chat's answer: what two people wrote on one gig

    def _uow(self) -> SqlSafetyUoW:
        return SqlSafetyUoW(self.session_factory)

    def report(self) -> FileReport:
        return FileReport(self._uow, self.clock)

    def blocks(self) -> Blocks:
        return Blocks(self._uow)

    def staff(self) -> StaffSafety:
        return StaffSafety(self._uow, self.clock)

    def reported_chat(self) -> ReadReportedChat:
        assert self.gig_chat, "the composition root wires Chat's answer"
        return ReadReportedChat(self._uow, self.gig_chat)

    def dismiss_signal(self) -> DismissSignal:
        return DismissSignal(self._uow, self.clock)

    def expire_suspensions(self) -> ExpireSuspensions:
        return ExpireSuspensions(self._uow, self.clock)

    def apply_bans(self) -> ApplyBans:
        return ApplyBans(self._uow, self.clock)

    def no_shows(self) -> NoShowDisputes:
        return NoShowDisputes(self._uow, self.clock, self.gig_labels)

    def my_disputes(self) -> MyDisputes:
        assert self.gig_parties and self.gig_labels, "the composition root wires Jobs' answers"
        return MyDisputes(self._uow, self.clock, self.gig_parties, self.gig_labels)

    def staff_disputes(self) -> StaffDisputes:
        assert self.gig_labels, "the composition root wires Jobs' answers"
        return StaffDisputes(self._uow, self.clock, self.gig_labels)

    def on_no_show_recorded(self, event: DomainEvent) -> None:
        NoShowPolicy(self._uow, self.clock)(event)

    # -- public answers for other modules (wired in the composition root)
    def apply_banned(self, user_id: uuid.UUID) -> bool:
        return self.apply_bans().banned(user_id)

    def no_show_count(self, user_id: uuid.UUID) -> int:
        """All that count, ever; withdrawn ones don't. For the person's own numbers (6.9)."""
        with self._uow() as uow:
            return uow.strikes.count_since(user_id, datetime.min.replace(tzinfo=UTC))

    def is_suspended(self, user_id: uuid.UUID) -> bool:
        """The truth about suspensions. Identity's account status is a copy of it, and a pending
        deletion replaces that copy."""
        with self._uow() as uow:
            return bool(uow.safety.active_suspensions(user_id, self.clock.now()))

    def suspended_by_staff(self, user_id: uuid.UUID) -> bool:
        """Not the automatic hide after three reports: anyone can cause that one."""
        with self._uow() as uow:
            active = uow.safety.active_suspensions(user_id, self.clock.now())
            return any(s.source == "staff" for s in active)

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

    def evidence_about(
        self, user_ids: Collection[uuid.UUID]
    ) -> dict[uuid.UUID, Literal["report", "case"]]:
        """Who of these can't be erased yet (A3): an open report for harassment, fraud or
        something unsafe, or a running case about them. A case that has waited 30 days for the
        other person's answer no longer counts, or silence could keep someone's data forever."""
        from sqlalchemy import text

        with self.session_factory() as s:
            rows = s.execute(
                text(
                    """
                    SELECT reported_user_id AS user_id, 'report' AS kind FROM safety.reports
                    WHERE reported_user_id = ANY(CAST(:ids AS uuid[])) AND status = 'open'
                      AND reason IN ('harassment', 'fraud', 'unsafe')
                    UNION
                    SELECT against_id, 'case' FROM safety.disputes
                    WHERE against_id = ANY(CAST(:ids AS uuid[])) AND (status = 'open'
                       OR (status = 'waiting' AND updated_at > :now - interval '30 days'))
                    ORDER BY kind  -- 'report' comes last, so it wins below
                    """
                ),
                {"ids": [str(u) for u in user_ids], "now": self.clock.now()},
            ).all()
        return {r.user_id: r.kind for r in rows}

    def erase_user(self, user_id: uuid.UUID) -> None:
        """Blocks (both directions) deleted. Reports, strikes and suspensions stay: they're
        safety records about conduct, kept against the now-anonymous id (doc 4). Their cases
        stay too (staff may still owe someone an answer), without the words they wrote."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text("DELETE FROM safety.blocks WHERE blocker_id = :u OR blocked_id = :u"),
                {"u": user_id},
            )
            s.execute(
                text(
                    "UPDATE safety.dispute_messages SET body = :gone "
                    "WHERE author = 'user' AND author_id = :u"
                ),
                {"u": user_id, "gone": ERASED},
            )

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        """Reports and cases THEY opened (not those about them: that would expose the others)."""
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
            cases = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT d.case_no, d.job_id, d.kind, d.status, d.outcome, m.author, "
                        "m.body, m.created_at FROM safety.disputes d "
                        "JOIN safety.dispute_messages m ON m.dispute_id = d.id "
                        "WHERE d.opened_by = :u ORDER BY d.case_no, m.created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        return {"reports_filed": filed, "blocks": blocks, "cases": cases}


def build_safety(session_factory: sessionmaker[Session]) -> SafetyServices:
    return SafetyServices(session_factory)
