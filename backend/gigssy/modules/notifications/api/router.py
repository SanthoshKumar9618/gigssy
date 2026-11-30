"""Notifications FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(tags=["notifications"])


class MarkReadBody(BaseModel):
    item_ids: list[uuid.UUID]


class PreferencesBody(BaseModel):
    push_enabled: bool = True
    job_alert_radius_km: int = Field(default=5, ge=1, le=25)
    max_job_pushes_per_day: int = Field(default=20, ge=1, le=50)


@router.get("/inbox")
def get_inbox() -> dict[str, object]:
    return {"items": [], "unread_count": 0}


@router.post("/inbox/read", status_code=204)
def mark_inbox_read(body: MarkReadBody) -> None:
    return None


@router.put("/me/notification-prefs")
def update_notification_prefs(body: PreferencesBody) -> dict[str, object]:
    return body.model_dump()
