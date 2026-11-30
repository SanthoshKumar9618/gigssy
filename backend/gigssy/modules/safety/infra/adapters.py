"""In-memory safety repository."""

from __future__ import annotations

import uuid

from gigssy.modules.safety.domain.models import Block, Report, Suspension


class InMemorySafetyRepository:
    def __init__(self) -> None:
        self.reports: list[Report] = []
        self.blocks: set[tuple[uuid.UUID, uuid.UUID]] = set()
        self.suspensions: list[Suspension] = []

    def save_report(self, report: Report) -> None:
        self.reports.append(report)

    def recent_reports_against(self, user_id: uuid.UUID, since_hours: int = 24) -> int:
        return sum(1 for r in self.reports if r.reported_user_id == user_id)

    def add_block(self, block: Block) -> None:
        self.blocks.add((block.blocker_id, block.blocked_id))

    def remove_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> None:
        self.blocks.discard((blocker_id, blocked_id))

    def is_blocked(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> bool:
        return (blocker_id, blocked_id) in self.blocks

    def save_suspension(self, suspension: Suspension) -> None:
        self.suspensions.append(suspension)

    def active_suspensions(self, user_id: uuid.UUID) -> list[Suspension]:
        return [s for s in self.suspensions if s.user_id == user_id and s.lifted_at is None]
