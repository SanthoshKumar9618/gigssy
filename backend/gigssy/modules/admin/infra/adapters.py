"""In-memory append-only audit log adapter for tests and local runs."""

from __future__ import annotations

from gigssy.modules.admin.domain.models import AdminActionLog


class InMemoryAuditLogRepository:
    def __init__(self) -> None:
        self.entries: list[AdminActionLog] = []

    def append(self, entry: AdminActionLog) -> None:
        self.entries.append(entry)
