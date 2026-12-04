"""Admin orchestrator use cases: logs every staff action to ops.audit_log."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.admin.domain.models import AdminActionLog
from gigssy.shared.kernel import Clock


class AuditLogRepository(Protocol):
    def append(self, entry: AdminActionLog) -> None: ...


@dataclass
class RecordAdminAction:
    audit_repo: AuditLogRepository
    clock: Clock

    def __call__(
        self,
        staff_id: uuid.UUID,
        action: str,
        entity_type: str,
        entity_id: uuid.UUID | None = None,
        data: dict[str, str] | None = None,
    ) -> AdminActionLog:
        entry = AdminActionLog(
            actor_id=staff_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            data=data or {},
            created_at=self.clock.now(),
        )
        self.audit_repo.append(entry)
        return entry
