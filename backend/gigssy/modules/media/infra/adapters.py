"""In-memory media repository and local signed URL object store stub."""

from __future__ import annotations

import uuid
from collections import deque

from gigssy.modules.media.domain.models import MediaFile
from gigssy.shared.kernel import NotFound


class InMemoryMediaRepository:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, MediaFile] = {}

    def get(self, media_id: uuid.UUID) -> MediaFile:
        if media_id not in self.rows:
            raise NotFound("media")
        return self.rows[media_id]

    def save(self, media: MediaFile) -> None:
        self.rows[media.id] = media


class LocalObjectStore:
    """Dev/test stand-in for Google Cloud Storage (signed URLs never point to supabase.co)."""

    def __init__(self) -> None:
        # Bounded: the worker runs for days; tests read the most recent deletes.
        self.deleted: deque[tuple[str, str]] = deque(maxlen=1000)

    def signed_put(self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600) -> str:
        return f"https://storage.googleapis.com/{bucket}/{key}?upload=1&ttl={ttl_seconds}"

    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str:
        return f"https://storage.googleapis.com/{bucket}/{key}?ttl={ttl_seconds}"

    def delete(self, bucket: str, key: str) -> None:
        self.deleted.append((bucket, key))
