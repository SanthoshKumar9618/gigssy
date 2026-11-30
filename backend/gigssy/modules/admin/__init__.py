"""Admin public module interface and DTOs (doc 3 & 10)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class AdminAuditEntryDTO:
    actor_id: uuid.UUID
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    created_at: datetime
