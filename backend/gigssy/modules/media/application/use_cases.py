"""Media use cases and ObjectStore port."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.media import MediaFactsDTO, SignedUrlDTO
from gigssy.modules.media.domain.models import (
    MediaFile,
    MediaPurpose,
    MediaStatus,
    bucket_for_purpose,
)
from gigssy.shared.kernel import NotFound, new_id


class ObjectStore(Protocol):
    def signed_put(
        self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600
    ) -> str: ...
    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str: ...
    def delete(self, bucket: str, key: str) -> None: ...


class MediaRepository(Protocol):
    def get(self, media_id: uuid.UUID) -> MediaFile: ...
    def save(self, media: MediaFile) -> None: ...


@dataclass
class CreateSignedUploadUrl:
    repo: MediaRepository
    store: ObjectStore

    def __call__(
        self, owner_id: uuid.UUID, purpose: MediaPurpose, content_type: str, size_bytes: int
    ) -> SignedUrlDTO:
        media_id = new_id()
        bucket = bucket_for_purpose(purpose)
        object_key = f"{owner_id}/{purpose.value}/{media_id}"
        record = MediaFile(
            id=media_id,
            owner_id=owner_id,
            bucket=bucket,
            object_key=object_key,
            purpose=purpose,
            content_type=content_type,
            size_bytes=size_bytes,
        )
        self.repo.save(record)
        url = self.store.signed_put(bucket.value, object_key, content_type, ttl_seconds=600)
        return SignedUrlDTO(media_id=media_id, url=url, expires_in_seconds=600)


@dataclass
class MarkMediaReady:
    repo: MediaRepository

    def __call__(self, media_id: uuid.UUID) -> MediaFile:
        record = self.repo.get(media_id)
        record.status = MediaStatus.READY
        self.repo.save(record)
        return record


@dataclass
class CompleteUpload:
    """The uploader says the PUT finished: pending -> ready. Not yours = not found."""

    repo: MediaRepository

    def __call__(self, media_id: uuid.UUID, user_id: uuid.UUID) -> None:
        record = self.repo.get(media_id)  # unknown id -> NotFound
        if record.owner_id != user_id:
            raise NotFound("media")
        if record.status is MediaStatus.PENDING:
            MarkMediaReady(self.repo)(media_id)


@dataclass
class InProcessMediaGateway:
    repo: MediaRepository
    store: ObjectStore

    def signed_upload_url(
        self, owner_id: uuid.UUID, purpose: str, content_type: str, size_bytes: int
    ) -> SignedUrlDTO:
        return CreateSignedUploadUrl(self.repo, self.store)(
            owner_id, MediaPurpose(purpose), content_type, size_bytes
        )

    def describe(self, media_id: uuid.UUID) -> MediaFactsDTO | None:
        try:
            record = self.repo.get(media_id)
        except NotFound:
            return None
        return MediaFactsDTO(record.id, record.owner_id, record.purpose.value, record.status.value)

    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str:
        record = self.repo.get(media_id)
        if record.status is MediaStatus.DELETED:
            raise NotFound("media")
        return self.store.signed_get(
            record.bucket.value, record.object_key, ttl_seconds=ttl_seconds
        )
