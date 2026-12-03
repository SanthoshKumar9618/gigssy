"""Composition root for Media (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.media.application.use_cases import (
    CompleteUpload,
    CreateSignedUploadUrl,
    ImageSanitizer,
    InProcessMediaGateway,
    ObjectStore,
)
from gigssy.modules.media.infra.adapters import (
    GcsObjectStore,
    LocalObjectStore,
    PillowImageSanitizer,
)
from gigssy.modules.media.infra.postgres import SqlMediaRepository, SqlMediaRetention
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


@dataclass
class MediaServices:
    repo: SqlMediaRepository
    store: ObjectStore
    clock: Clock = field(default_factory=SystemClock)
    sanitizer: ImageSanitizer = field(default_factory=PillowImageSanitizer)

    def __post_init__(self) -> None:
        self.retention = SqlMediaRetention(self.repo.session_factory)

    # -- worker
    def on_kyc_decided(self, event: DomainEvent) -> None:
        """KycDecided -> start the 30-day retention clock on that submission's files."""
        raw = str(event.payload.get("media_ids") or "")
        ids = [uuid.UUID(x) for x in raw.split(",") if x]
        self.retention.schedule_kyc(ids, event.occurred_at)

    def purge_expired(self) -> int:
        """Daily: delete KYC files past their retention date."""
        return self.retention.purge_due(self.store, self.clock.now())

    def create_upload_url(self) -> CreateSignedUploadUrl:
        return CreateSignedUploadUrl(self.repo, self.store)

    def complete_upload(self) -> CompleteUpload:
        return CompleteUpload(self.repo, self.store, self.sanitizer)

    @property
    def gateway(self) -> InProcessMediaGateway:
        """Public interface other modules use (signed URLs, describe)."""
        return InProcessMediaGateway(self.repo, self.store)

    # -- DPDP (Phase 4d)
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Every file they own (KYC images, avatar, 360° photo, certificate) is due for
        deletion now; the retention purge deletes the objects and marks the rows."""
        from sqlalchemy import text

        with self.repo.session_factory.begin() as s:
            s.execute(
                text(
                    "UPDATE media.files SET delete_after = now() "
                    "WHERE owner_id = :u AND status <> 'deleted'"
                ),
                {"u": user_id},
            )
        self.purge_expired()

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.repo.session_factory() as s:
            files = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT id, purpose, content_type, status, created_at FROM media.files "
                        "WHERE owner_id = :u ORDER BY created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        return {"files": files}


def _build_store(settings: Settings) -> ObjectStore:
    if settings.storage_backend == "local":
        # Signed URLs are local stand-ins that never point at *.supabase.co.
        return LocalObjectStore()
    if settings.storage_backend == "gcs":
        if not settings.gcs_bucket_prefix:
            raise RuntimeError("STORAGE_BACKEND=gcs needs GCS_BUCKET_PREFIX")
        try:
            from google.cloud import storage  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("STORAGE_BACKEND=gcs needs `pip install .[gcp]`") from exc
        return GcsObjectStore(
            storage.Client(), settings.gcs_bucket_prefix, settings.gcs_signer_email or None
        )
    raise RuntimeError(f"unknown STORAGE_BACKEND={settings.storage_backend!r}")


def build_media(settings: Settings, session_factory: sessionmaker[Session]) -> MediaServices:
    return MediaServices(repo=SqlMediaRepository(session_factory), store=_build_store(settings))
