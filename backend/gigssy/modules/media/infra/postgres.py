"""Postgres adapter for Media (doc 4: media.files). Metadata only; bytes live in the bucket."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.media.domain.models import MediaBucket, MediaFile, MediaPurpose, MediaStatus
from gigssy.shared.kernel import NotFound

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass
class SqlMediaRepository:
    """``MediaRepository``: each call is its own short transaction (media rows are standalone)."""

    session_factory: sessionmaker[Session]

    def get(self, media_id: uuid.UUID) -> MediaFile:
        with self.session_factory() as s:
            row = (
                s.execute(
                    text(
                        """
                    SELECT id, owner_id, bucket, object_key, purpose, content_type, size_bytes,
                           status, delete_after
                    FROM media.files WHERE id = :id
                    """
                    ),
                    {"id": media_id},
                )
                .mappings()
                .first()
            )
        if row is None:
            raise NotFound("media")
        return MediaFile(
            id=row["id"],
            owner_id=row["owner_id"],
            bucket=MediaBucket(row["bucket"]),
            object_key=row["object_key"],
            purpose=MediaPurpose(row["purpose"]),
            content_type=row["content_type"],
            size_bytes=int(row["size_bytes"]),
            status=MediaStatus(row["status"]),
            delete_after=row["delete_after"],
        )

    def save(self, media: MediaFile) -> None:
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    """
                    INSERT INTO media.files
                        (id, owner_id, bucket, object_key, purpose, content_type, size_bytes,
                         status, delete_after)
                    VALUES (:id, :owner_id, :bucket, :object_key, :purpose, :content_type,
                            :size_bytes, :status, :delete_after)
                    ON CONFLICT (id) DO UPDATE SET
                        status = EXCLUDED.status, delete_after = EXCLUDED.delete_after
                    """
                ),
                {
                    "id": media.id,
                    "owner_id": media.owner_id,
                    "bucket": media.bucket.value,
                    "object_key": media.object_key,
                    "purpose": media.purpose.value,
                    "content_type": media.content_type,
                    "size_bytes": media.size_bytes,
                    "status": media.status.value,
                    "delete_after": media.delete_after,
                },
            )
