"""Media public module interface and DTOs."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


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


class MediaGateway(Protocol):
    def signed_upload_url(
        self, owner_id: uuid.UUID, purpose: str, content_type: str, size_bytes: int
    ) -> SignedUrlDTO: ...
    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str: ...
    def describe(self, media_id: uuid.UUID) -> MediaFactsDTO | None: ...
    def discard(self, media_id: uuid.UUID) -> None: ...
