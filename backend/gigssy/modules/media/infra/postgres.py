"""Postgres adapter for Media (doc 4: media.files). Metadata only; bytes live in the bucket."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.media.domain.models import MediaBucket, MediaFile, MediaPurpose, MediaStatus
from gigssy.shared.kernel import NotFound

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.modules.media.application.use_cases import ObjectStore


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


KYC_RETENTION_DAYS = 30  # doc 4: KYC files kept until decision + 30 days


@dataclass
class SqlMediaRetention:
    """KYC file retention (doc 4, DPDP storage limitation).

    1. ``schedule_kyc``: on KycDecided, stamp ``delete_after = decision + 30 days`` on that
       submission's files (only the private KYC bucket; same value on redelivery).
    2. ``purge_due``: the worker deletes due objects from storage, then marks the row
       ``deleted``. Storage first: if we crash in between, the next run deletes again, which is
       harmless. The row stays (KYC rows reference it), and reads return 404 from then on.
    """

    session_factory: sessionmaker[Session]

    def schedule_kyc(self, media_ids: list[uuid.UUID], decided_at: datetime) -> int:
        if not media_ids:
            return 0
        with self.session_factory.begin() as s:
            result = s.execute(
                text(
                    """
                    UPDATE media.files
                    SET delete_after = CAST(:decided AS timestamptz) + make_interval(days => :days)
                    WHERE id = ANY(:ids) AND bucket = 'kyc-private' AND status <> 'deleted'
                    """
                ),
                {"ids": media_ids, "decided": decided_at, "days": KYC_RETENTION_DAYS},
            )
            return int(getattr(result, "rowcount", 0) or 0)

    def purge_due(self, store: ObjectStore, now: datetime, limit: int = 200) -> int:
        with self.session_factory.begin() as s:
            rows = (
                s.execute(
                    text(
                        """
                        SELECT id, bucket, object_key FROM media.files
                        WHERE delete_after <= :now AND status <> 'deleted'
                        ORDER BY delete_after
                        LIMIT :limit
                        FOR UPDATE SKIP LOCKED
                        """
                    ),
                    {"now": now, "limit": limit},
                )
                .mappings()
                .all()
            )
            for r in rows:
                store.delete(r["bucket"], r["object_key"])
                s.execute(
                    text("UPDATE media.files SET status = 'deleted' WHERE id = :id"),
                    {"id": r["id"]},
                )
            return len(rows)
