"""Safety use cases and ports."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Protocol

from gigssy.modules.safety.domain.models import Block, Report, ReportReason, Suspension
from gigssy.shared.kernel import Clock, DomainEvent, new_id
from gigssy.shared.outbox import EventOutbox


class SafetyRepository(Protocol):
    def save_report(self, report: Report) -> None: ...
    def recent_reports_against(self, user_id: uuid.UUID, since_hours: int = 24) -> int: ...
    def add_block(self, block: Block) -> None: ...
    def remove_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> None: ...
    def is_blocked(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> bool: ...
    def save_suspension(self, suspension: Suspension) -> None: ...
    def active_suspensions(self, user_id: uuid.UUID) -> list[Suspension]: ...


@dataclass
class ReportUser:
    repo: SafetyRepository
    outbox: EventOutbox

    def __call__(
        self,
        reporter_id: uuid.UUID,
        reported_user_id: uuid.UUID,
        reason: ReportReason,
        job_id: uuid.UUID | None = None,
        details: str | None = None,
    ) -> Report:
        report = Report(
            id=new_id(),
            reporter_id=reporter_id,
            reported_user_id=reported_user_id,
            reason=reason,
            job_id=job_id,
            details=details,
        )
        self.repo.save_report(report)
        self.outbox.add(
            [
                DomainEvent(
                    "UserReported",
                    report.id,
                    {
                        "report_id": str(report.id),
                        "reported_user_id": str(reported_user_id),
                        "reason": reason.value,
                    },
                )
            ]
        )
        return report


@dataclass
class SuspendUser:
    repo: SafetyRepository
    outbox: EventOutbox
    clock: Clock

    def __call__(
        self,
        user_id: uuid.UUID,
        reason: str,
        staff_id: uuid.UUID,
        duration_days: int | None = None,
    ) -> Suspension:
        now = self.clock.now()
        ends_at = now + timedelta(days=duration_days) if duration_days else None
        susp = Suspension(
            id=new_id(),
            user_id=user_id,
            reason=reason,
            created_by=staff_id,
            starts_at=now,
            ends_at=ends_at,
        )
        self.repo.save_suspension(susp)
        self.outbox.add(
            [
                DomainEvent(
                    "UserSuspended",
                    susp.id,
                    {"user_id": str(user_id), "reason": reason},
                )
            ]
        )
        return susp


@dataclass
class InProcessSafetyGateway:
    repo: SafetyRepository
    clock: Clock

    def is_blocked(self, blocker_id: uuid.UUID, target_id: uuid.UUID) -> bool:
        return self.repo.is_blocked(blocker_id, target_id)

    def is_suspended(self, user_id: uuid.UUID) -> bool:
        now = self.clock.now()
        return any(s.is_active(now) for s in self.repo.active_suspensions(user_id))
