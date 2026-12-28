"""Payments public module interface and DTOs (doc 3 & 5)."""

from __future__ import annotations

import uuid
from typing import Protocol


class UnlockChecker(Protocol):
    def is_unlocked(self, application_id: uuid.UUID) -> bool: ...
