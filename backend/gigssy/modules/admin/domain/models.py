"""Admin bounded context: audit actions & operational KPI snapshot."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class AdminActionLog:
    actor_id: uuid.UUID
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    data: dict[str, str]
    created_at: datetime


@dataclass(frozen=True)
class OpsKpiSnapshot:
    open_jobs: int
    applications_today: int
    unlocks_today: int
    unlock_to_hire_pct: float
    kyc_queue_depth: int
    oldest_kyc_minutes: int
    dead_letters_count: int
