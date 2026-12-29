"""Media use cases and ObjectStore port."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Protocol

from gigssy.modules.media import MediaFactsDTO, SignedUrlDTO
from gigssy.modules.media.domain.models import (
    MAX_MEDIA_BYTES,
    MediaFile,
    MediaPurpose,
    MediaStatus,
    UploadMissing,
    UploadRejected,
    bucket_for_purpose,
    sniff_content_type,
)
from gigssy.shared.kernel import Clock, DomainError, NotFound, SystemClock, new_id

# A profile photo is shown to other people, so it must be a photo the sanitizer can clean
# (EXIF/GPS stripped on complete). A PDF "avatar" would skip that and can't be displayed.
# A selfie goes to the face check, which takes photos only.
PHOTO_ONLY_PURPOSES = frozenset({MediaPurpose.AVATAR, MediaPurpose.KYC_SELFIE})
SERVER_PHOTO_DAYS = 60


class ObjectStore(Protocol):
    def signed_put(
        self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600
    ) -> str: ...
    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str: ...
    def delete(self, bucket: str, key: str) -> None: ...
    def read(self, bucket: str, key: str) -> bytes | None:
        """The object's bytes, or None if it does not exist."""
        ...

    def write(self, bucket: str, key: str, data: bytes, content_type: str) -> None: ...

    # True for real storage: "complete" without an object is an error. The local stand-in
    # has no bytes (the app's PUT goes nowhere), so it lets "complete" through unchecked.
    requires_object: bool


class ImageSanitizer(Protocol):
    def sanitize(self, data: bytes, content_type: str) -> bytes:
        """Re-encode an image with NO metadata (EXIF/GPS, XMP, comments). Raises
        ``UploadRejected`` if it cannot be decoded."""
        ...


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
        if purpose in PHOTO_ONLY_PURPOSES and not content_type.startswith("image/"):
            raise DomainError(f"a {purpose.value} must be a photo (JPEG, PNG or WebP)")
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
    """The uploader says the PUT finished: check the bytes, clean them, pending -> ready.

    Not yours = not found. Checks (doc 3/HLD "a worker strips EXIF and GPS data"):
    the object exists, is at most 8 MB and at most the size declared, and its magic bytes
    match the declared type (a ``.jpg`` that is really an HTML page is refused). Photos are
    re-encoded without metadata, so a phone's GPS tag never reaches a reviewer or the
    other party. A refused file is marked ``rejected`` and deleted from the bucket.
    """

    repo: MediaRepository
    store: ObjectStore | None = None
    sanitizer: ImageSanitizer | None = None

    def __call__(self, media_id: uuid.UUID, user_id: uuid.UUID) -> None:
        record = self.repo.get(media_id)  # unknown id -> NotFound
        if record.owner_id != user_id:
            raise NotFound("media")
        if record.status is not MediaStatus.PENDING:
            return  # idempotent: a retry after success changes nothing
        if self.store is not None:
            self._verify_and_clean(record)
        MarkMediaReady(self.repo)(media_id)

    def _verify_and_clean(self, record: MediaFile) -> None:
        assert self.store is not None
        bucket, key = record.bucket.value, record.object_key
        data = self.store.read(bucket, key)
        if data is None:
            if self.store.requires_object:
                raise UploadMissing("no file was uploaded for this media id yet")
            return
        try:
            if len(data) > min(record.size_bytes, MAX_MEDIA_BYTES):
                raise UploadRejected("file is larger than declared")
            if sniff_content_type(data[:16]) != record.content_type:
                raise UploadRejected("file content does not match its declared type")
            if record.content_type.startswith("image/") and self.sanitizer is not None:
                self.store.write(
                    bucket,
                    key,
                    self.sanitizer.sanitize(data, record.content_type),
                    record.content_type,
                )
        except UploadRejected:
            record.status = MediaStatus.REJECTED
            self.repo.save(record)
            self.store.delete(bucket, key)
            raise


@dataclass
class InProcessMediaGateway:
    repo: MediaRepository
    store: ObjectStore
    clock: Clock = field(default_factory=SystemClock)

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

    def read_bytes(self, media_id: uuid.UUID) -> bytes | None:
        """The file itself, for a check another module runs on it. None: gone or not ready."""
        try:
            record = self.repo.get(media_id)
        except NotFound:
            return None
        if record.status is not MediaStatus.READY:
            return None
        return self.store.read(record.bucket.value, record.object_key)

    def store_photo(self, owner_id: uuid.UUID, purpose: str, data: bytes) -> uuid.UUID:
        """A photo the server itself received (the DigiLocker document's). Checked like an
        upload. It never outlives ``SERVER_PHOTO_DAYS``, even if nobody ever decides on it;
        the KYC decision sets the usual 30 days."""
        content_type = sniff_content_type(data[:16])
        if content_type is None or not content_type.startswith("image/"):
            raise UploadRejected("not a photo")
        kind = MediaPurpose(purpose)
        media_id = new_id()
        record = MediaFile(
            id=media_id,
            owner_id=owner_id,
            bucket=bucket_for_purpose(kind),
            object_key=f"{owner_id}/{kind.value}/{media_id}",
            purpose=kind,
            content_type=content_type,
            size_bytes=len(data),
            status=MediaStatus.READY,
            delete_after=self.clock.now() + timedelta(days=SERVER_PHOTO_DAYS),
        )
        self.store.write(record.bucket.value, record.object_key, data, content_type)
        self.repo.save(record)
        return media_id

    def discard(self, media_id: uuid.UUID) -> None:
        """The owner no longer uses this file (e.g. a replaced profile photo): due for
        deletion now. The daily retention purge deletes the object and marks the row; the
        same clock as the purge (see ``MediaServices.erase_user``). Unknown id: nothing."""
        try:
            record = self.repo.get(media_id)
        except NotFound:
            return
        if record.status is MediaStatus.DELETED:
            return
        record.delete_after = self.clock.now()
        self.repo.save(record)
