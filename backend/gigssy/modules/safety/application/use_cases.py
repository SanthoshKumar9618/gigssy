"""Safety use cases and ports."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.safety.domain.models import Block, Report, ReportReason, Suspension
from gigssy.shared.kernel import DomainEvent, new_id
from gigssy.shared.outbox import EventOutbox


class SafetyRepository(Protocol):
    def save_report(self, report: Report) -> None: ...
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
