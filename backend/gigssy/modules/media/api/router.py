"""Media FastAPI endpoints (doc 3: signed direct-to-storage uploads)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from gigssy.modules.media.domain.models import MAX_MEDIA_BYTES, MediaPurpose, sniff_content_type
from gigssy.modules.media.infra.adapters import BadDevStorageLink, DiskObjectStore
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


# ---------------------------------------------------------------- local dev storage (F1)
# Only answers when the API runs with DiskObjectStore (APP_ENV=local); everywhere else these
# paths are 404, and they are left out of the OpenAPI contract. Real uploads go to GCS.
def _dev_store(media: MediaServices) -> DiskObjectStore:
    if not isinstance(media.store, DiskObjectStore):
        raise HTTPException(status_code=404)
    return media.store


@router.put("/dev-storage/{bucket}/{key:path}", status_code=204, include_in_schema=False)
async def dev_storage_put(
    bucket: str, key: str, exp: int, sig: str, request: Request, media: Media
) -> Response:
    store = _dev_store(media)
    try:
        store.check("PUT", bucket, key, exp, sig)
    except BadDevStorageLink as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_MEDIA_BYTES:
            raise HTTPException(status_code=413, detail="file too large")
    store.write(bucket, key, bytes(data), request.headers.get("content-type", ""))
    return Response(status_code=204)


@router.get("/dev-storage/{bucket}/{key:path}", include_in_schema=False)
def dev_storage_get(bucket: str, key: str, exp: int, sig: str, media: Media) -> Response:
    store = _dev_store(media)
    try:
        store.check("GET", bucket, key, exp, sig)
    except BadDevStorageLink as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    data = store.read(bucket, key)
    if data is None:
        raise HTTPException(status_code=404)
    return Response(
        content=data,
        media_type=sniff_content_type(data[:16]) or "application/octet-stream",
        headers={"Cache-Control": "private, no-store"},
    )
