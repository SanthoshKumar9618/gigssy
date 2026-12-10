"""Notifications FastAPI endpoints (doc 3 API surface): inbox + notification preferences.

Thin routers (doc 2): validate shape, call one use case, map to a response.
"""

from __future__ import annotations

import uuid
from datetime import datetime, time
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field, model_validator

from gigssy.modules.notifications import InboxItemDTO
from gigssy.modules.notifications.domain.models import NotificationPreferences
from gigssy.modules.notifications.infra.wiring import NotificationsServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import GeoPoint

router = APIRouter(tags=["notifications"])


def get_notifications(request: Request) -> NotificationsServices:
    services: NotificationsServices = request.app.state.notifications
    return services


Notifications = Annotated[NotificationsServices, Depends(get_notifications)]


# ---------------------------------------------------------------- schemas
class InboxItemOut(BaseModel):
    id: uuid.UUID
    type: str
    title: str
    body: str
    data: dict[str, Any]
    read: bool
    created_at: datetime | None

    @classmethod
    def of(cls, i: InboxItemDTO) -> InboxItemOut:
        return cls(
            id=i.id,
            type=i.type,
            title=i.title,
            body=i.body,
            data=i.data,
            read=i.read_at is not None,
            created_at=i.created_at,
        )


class InboxOut(BaseModel):
    items: list[InboxItemOut]
    unread_count: int
    next_before: datetime | None = Field(description="Pass as ?before= for the next page")


class MarkReadBody(BaseModel):
    item_ids: list[uuid.UUID] | None = Field(
        default=None, max_length=200, description="Omit to mark everything read"
    )


class PreferencesBody(BaseModel):
    push_enabled: bool = True
    job_alert_radius_km: int = Field(default=5, ge=1, le=25)
    max_job_pushes_per_day: int = Field(default=20, ge=1, le=50)
    quiet_from: time | None = Field(default=None, examples=["22:00"], description="IST")
    quiet_to: time | None = Field(default=None, examples=["07:00"], description="IST")
    alert_lat: float | None = Field(default=None, ge=-90, le=90, examples=[12.9784])
    alert_lng: float | None = Field(default=None, ge=-180, le=180, examples=[77.6408])

    @model_validator(mode="after")
    def _pairs(self) -> PreferencesBody:
        if (self.alert_lat is None) != (self.alert_lng is None):
            raise ValueError("send both alert_lat and alert_lng, or neither")
        if (self.quiet_from is None) != (self.quiet_to is None):
            raise ValueError("send both quiet_from and quiet_to, or neither")
        return self


class PreferencesOut(PreferencesBody):
    @classmethod
    def of(cls, p: NotificationPreferences) -> PreferencesOut:
        loc = p.alert_location
        return cls(
            push_enabled=p.push_enabled,
            job_alert_radius_km=p.job_alert_radius_km,
            max_job_pushes_per_day=p.max_job_pushes_per_day,
            quiet_from=p.quiet_from,
            quiet_to=p.quiet_to,
            alert_lat=loc.lat if loc else None,
            alert_lng=loc.lng if loc else None,
        )


# ---------------------------------------------------------------- endpoints
@router.get("/inbox", response_model=InboxOut)
def get_inbox(
    user_id: CurrentUser,
    svc: Notifications,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    before: datetime | None = None,
) -> InboxOut:
    page = svc.inbox()(user_id, limit, before)
    return InboxOut(
        items=[InboxItemOut.of(i) for i in page.items],
        unread_count=page.unread_count,
        next_before=page.next_before,
    )


@router.post("/inbox/read", status_code=204)
def mark_inbox_read(body: MarkReadBody, user_id: CurrentUser, svc: Notifications) -> None:
    svc.mark_read()(user_id, body.item_ids)


@router.get("/me/notification-prefs", response_model=PreferencesOut)
def get_notification_prefs(user_id: CurrentUser, svc: Notifications) -> PreferencesOut:
    return PreferencesOut.of(svc.get_prefs()(user_id))


@router.put("/me/notification-prefs", response_model=PreferencesOut)
def update_notification_prefs(
    body: PreferencesBody, user_id: CurrentUser, svc: Notifications
) -> PreferencesOut:
    loc = (
        GeoPoint(body.alert_lat, body.alert_lng)
        if body.alert_lat is not None and body.alert_lng is not None
        else None
    )
    prefs = NotificationPreferences(
        user_id=user_id,
        push_enabled=body.push_enabled,
        job_alert_radius_km=body.job_alert_radius_km,
        quiet_from=body.quiet_from,
        quiet_to=body.quiet_to,
        max_job_pushes_per_day=body.max_job_pushes_per_day,
        alert_location=loc,
    )
    return PreferencesOut.of(svc.update_prefs()(prefs))
