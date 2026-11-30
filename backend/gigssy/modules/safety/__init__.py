"""Safety public module interface and DTOs (doc 3 & 6)."""

from __future__ import annotations

import uuid
from typing import Protocol


class SafetyGateway(Protocol):
    def is_blocked(self, blocker_id: uuid.UUID, target_id: uuid.UUID) -> bool: ...
    def is_suspended(self, user_id: uuid.UUID) -> bool: ...
