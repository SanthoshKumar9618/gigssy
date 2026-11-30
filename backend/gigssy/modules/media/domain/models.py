"""Media bounded context: signed direct-to-storage uploads and retention rules."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum

from gigssy.shared.kernel import DomainError

MAX_MEDIA_BYTES = 8 * 1024 * 1024  # 8 MB cap (doc 3 & 4)


class MediaBucket(StrEnum):
    KYC_PRIVATE = "kyc-private"
    JOBS_MEDIA = "jobs-media"
    AVATARS = "avatars"


class MediaPurpose(StrEnum):
    KYC_ID_FRONT = "kyc_id_front"
    KYC_ID_BACK = "kyc_id_back"
    KYC_SELFIE = "kyc_selfie"
    BUSINESS_PROOF = "business_proof"
    POLICE_CERTIFICATE = "police_certificate"
    JOB_360 = "job_360"
    AVATAR = "avatar"


class MediaStatus(StrEnum):
    PENDING = "pending"
    READY = "ready"
    REJECTED = "rejected"
    DELETED = "deleted"


ALLOWED_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp", "application/pdf"})


def bucket_for_purpose(purpose: MediaPurpose) -> MediaBucket:
    if purpose in {
        MediaPurpose.KYC_ID_FRONT,
        MediaPurpose.KYC_ID_BACK,
        MediaPurpose.KYC_SELFIE,
        MediaPurpose.BUSINESS_PROOF,
        MediaPurpose.POLICE_CERTIFICATE,
    }:
        return MediaBucket.KYC_PRIVATE
    if purpose is MediaPurpose.JOB_360:
        return MediaBucket.JOBS_MEDIA
    return MediaBucket.AVATARS


@dataclass
class MediaFile:
    id: uuid.UUID
    owner_id: uuid.UUID
    bucket: MediaBucket
    object_key: str
    purpose: MediaPurpose
    content_type: str
    size_bytes: int
    status: MediaStatus = MediaStatus.PENDING
    delete_after: datetime | None = None

    def __post_init__(self) -> None:
        if self.content_type not in ALLOWED_CONTENT_TYPES:
            raise DomainError("unsupported media content type")
        if not 1 <= self.size_bytes <= MAX_MEDIA_BYTES:
            raise DomainError("file size must be between 1 byte and 8 MB")
