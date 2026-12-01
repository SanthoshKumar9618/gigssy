"""Media FastAPI endpoints (doc 3: signed direct-to-storage uploads)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from gigssy.modules.media.domain.models import MAX_MEDIA_BYTES, MediaPurpose
from gigssy.modules.media.infra.wiring import MediaServices
from gigssy.shared.auth import CurrentUser

router = APIRouter(tags=["media"])


def get_media(request: Request) -> MediaServices:
    services: MediaServices = request.app.state.media
    return services


Media = Annotated[MediaServices, Depends(get_media)]


class UploadUrlRequestBody(BaseModel):
    purpose: MediaPurpose
    content_type: str = Field(..., pattern=r"^(image/(jpeg|png|webp)|application/pdf)$")
    size_bytes: int = Field(..., ge=1, le=MAX_MEDIA_BYTES)


class UploadUrlResponse(BaseModel):
    media_id: uuid.UUID
    upload_url: str
    expires_in_seconds: int


@router.post("/media/upload-url", status_code=201, response_model=UploadUrlResponse)
def create_upload_url(
    body: UploadUrlRequestBody, user_id: CurrentUser, media: Media
) -> UploadUrlResponse:
    """Step 1 of any upload: get a 10-minute signed PUT URL. Image bytes never pass through
    the API; the app uploads straight to the private bucket (doc 3)."""
    dto = media.create_upload_url()(user_id, body.purpose, body.content_type, body.size_bytes)
    return UploadUrlResponse(
        media_id=dto.media_id, upload_url=dto.url, expires_in_seconds=dto.expires_in_seconds
    )


@router.post("/media/{media_id}/complete", status_code=204)
def complete_upload(media_id: uuid.UUID, user_id: CurrentUser, media: Media) -> None:
    """Step 2: tell us the PUT finished. In production a Cloud Storage "object finalized"
    notification does this after stripping EXIF (GPS!) from photos; locally the app calls it.
    Owner only; the file then becomes readable through signed URLs."""
    media.complete_upload()(media_id, user_id)
