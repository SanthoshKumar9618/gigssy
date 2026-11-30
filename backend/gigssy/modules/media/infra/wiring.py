"""Composition root for Media (doc 5, DIP)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from gigssy.modules.media.application.use_cases import (
    CreateSignedUploadUrl,
    InProcessMediaGateway,
    ObjectStore,
)
from gigssy.modules.media.infra.adapters import LocalObjectStore
from gigssy.modules.media.infra.postgres import SqlMediaRepository

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


@dataclass
class MediaServices:
    repo: SqlMediaRepository
    store: ObjectStore

    def create_upload_url(self) -> CreateSignedUploadUrl:
        return CreateSignedUploadUrl(self.repo, self.store)

    @property
    def gateway(self) -> InProcessMediaGateway:
        """Public interface other modules use (signed URLs, describe)."""
        return InProcessMediaGateway(self.repo, self.store)


def build_media(settings: Settings, session_factory: sessionmaker[Session]) -> MediaServices:
    # Google Cloud Storage adapter (V4 signed URLs) arrives with the GCP project (doc 9);
    # until then signed URLs are local stand-ins that never point at *.supabase.co.
    return MediaServices(repo=SqlMediaRepository(session_factory), store=LocalObjectStore())
