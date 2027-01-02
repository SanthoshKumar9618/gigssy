"""Notifications FastAPI endpoints (doc 3 API surface): inbox + notification preferences.

Thin routers (doc 2): validate shape, call one use case, map to a response.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict
from datetime import date, datetime, time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

from gigssy.modules.notifications import InboxItemDTO
from gigssy.modules.notifications.domain.availability import SLOTS, Availability
from gigssy.modules.notifications.domain.models import IST, NotificationPreferences
from gigssy.modules.notifications.infra.reminders import Reminder
from gigssy.modules.notifications.infra.wiring import NotificationsServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.months import MONTH_PATTERN
from gigssy.shared.months import month as month_window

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


Slot = Annotated[str, Field(pattern=r"^(mon|tue|wed|thu|fri|sat|sun)_(morning|afternoon|evening)$")]


class AvailabilityBody(BaseModel):
    available_today: bool = Field(description="Shown on my profile; ends by itself at midnight")
    week: list[Slot] = Field(
        max_length=len(SLOTS),
        description="Times I usually work: morning 6-12, afternoon 12-17, evening 17-22 (IST). "
        "Empty = any time. New-gig alerts come only for gigs that start in these",
    )
    paused_from: date | None = Field(default=None, description="No new-gig alerts from this day")
    paused_to: date | None = Field(default=None, description="... to this day, included")

    @model_validator(mode="after")
    def _break(self) -> AvailabilityBody:
        if (self.paused_from is None) != (self.paused_to is None):
            raise ValueError("send both paused_from and paused_to, or neither")
        if self.paused_from and self.paused_to and self.paused_to < self.paused_from:
            raise ValueError("paused_to is before paused_from")
        return self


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


def _availability_out(a: Availability, now: datetime) -> AvailabilityBody:
    over = a.paused_to is not None and a.paused_to < now.astimezone(IST).date()
    return AvailabilityBody(
        available_today=a.free_today(now),
        week=[slot for slot in SLOTS if slot in a.week],
        paused_from=None if over else a.paused_from,
        paused_to=None if over else a.paused_to,
    )


@router.get("/me/availability", response_model=AvailabilityBody)
def get_availability(user_id: CurrentUser, svc: Notifications) -> AvailabilityBody:
    return _availability_out(svc.availability(user_id), svc.clock.now())


@router.put("/me/availability", response_model=AvailabilityBody)
def set_availability(
    body: AvailabilityBody, user_id: CurrentUser, svc: Notifications
) -> AvailabilityBody:
    """Only new-gig alerts follow it: I can still apply to any gig, and messages, invitations and
    news about my own gigs still come."""
    now = svc.clock.now()
    today = now.astimezone(IST).date()
    a = Availability(
        user_id,
        frozenset(body.week),
        today if body.available_today else None,
        body.paused_from,
        body.paused_to,
    )
    svc.store.save_availability(a)
    return _availability_out(a, now)


# ---------------------------------------------------------------- own reminders (calendar)
class ReminderBody(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] = (
        Field(examples=["Buy cleaning materials"])
    )
    at: AwareDatetime = Field(description="What it is about; the calendar shows it on this day")
    minutes_before: Literal[0, 60, 1440] = Field(default=0, description="Told this much earlier")


class ReminderOut(BaseModel):
    reminder_id: uuid.UUID
    text: str
    at: datetime
    minutes_before: int


class RemindersOut(BaseModel):
    month: str = Field(description="YYYY-MM, a month in India")
    first_month: str | None = Field(description="Month of my first reminder, if any")
    items: list[ReminderOut] = Field(description="Earliest first")


@router.get("/me/reminders", response_model=RemindersOut)
def my_reminders(
    user_id: CurrentUser,
    svc: Notifications,
    month: Annotated[
        str | None, Query(pattern=MONTH_PATTERN, description="YYYY-MM; leave out for this month")
    ] = None,
) -> RemindersOut:
    found = svc.reminders().of(user_id, month_window(month, svc.clock.now()))
    return RemindersOut(**asdict(found))


@router.put("/me/reminders/{reminder_id}", status_code=204)
def save_reminder(
    reminder_id: uuid.UUID, body: ReminderBody, user_id: CurrentUser, svc: Notifications
) -> None:
    """New, or changed. The app makes the id, so a retry saves the same one. ``422 REMINDER_PAST``
    when I would have been told before now; ``409 REMINDERS_FULL`` at 100 that are still to come."""
    svc.reminders().save(user_id, Reminder(reminder_id, body.text, body.at, body.minutes_before))


@router.delete("/me/reminders/{reminder_id}", status_code=204)
def delete_reminder(reminder_id: uuid.UUID, user_id: CurrentUser, svc: Notifications) -> None:
    """Again = no change."""
    svc.reminders().delete(user_id, reminder_id)
