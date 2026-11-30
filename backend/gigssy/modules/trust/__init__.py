"""Trust public module interface and DTOs (doc 3 & 6)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class TrustStatusDTO:
    user_id: uuid.UUID
    kyc_status: str
    police_status: str


class TrustGateway(Protocol):
    def kyc_status(self, user_id: uuid.UUID) -> str: ...
    def has_police_clearance(self, user_id: uuid.UUID) -> bool: ...
