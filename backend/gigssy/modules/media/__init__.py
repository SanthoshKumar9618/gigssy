"""Media public module interface and DTOs."""

from __future__ import annotations

import uuid
from dataclasses import dataclass


@dataclass(frozen=True)
class SignedUrlDTO:
    media_id: uuid.UUID
    url: str
    expires_in_seconds: int


@dataclass(frozen=True)
class MediaFactsDTO:
    """What other modules may know about a file: who owns it, what for, its state."""

    media_id: uuid.UUID
    owner_id: uuid.UUID
    purpose: str
    status: str
