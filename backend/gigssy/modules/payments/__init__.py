"""Payments public module interface and DTOs (doc 3 & 5)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class UnlockOrderDTO:
    order_id: uuid.UUID
    gateway: str
    gateway_order_id: str
    amount_paise: int
    currency: str


class UnlockChecker(Protocol):
    def is_unlocked(self, application_id: uuid.UUID) -> bool: ...
