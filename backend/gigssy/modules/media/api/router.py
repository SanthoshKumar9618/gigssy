"""Media FastAPI endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from gigssy.modules.media.domain.models import MAX_MEDIA_BYTES, MediaPurpose
from gigssy.shared.kernel import new_id

router = APIRouter(tags=["media"])


class UploadUrlRequestBody(BaseModel):
    purpose: MediaPurpose
    content_type: str = Field(..., pattern=r"^(image/(jpeg|png|webp)|application/pdf)$")
    size_bytes: int = Field(..., ge=1, le=MAX_MEDIA_BYTES)


@router.post("/media/upload-url", status_code=201)
def create_upload_url(body: UploadUrlRequestBody) -> dict[str, object]:
    media_id: uuid.UUID = new_id()
    return {
        "media_id": str(media_id),
        "upload_url": f"https://storage.googleapis.com/gigssy-local/{body.purpose.value}/{media_id}",
        "expires_in_seconds": 600,
    }
