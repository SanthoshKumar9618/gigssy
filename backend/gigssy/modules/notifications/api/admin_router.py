"""Staff console endpoints for Notifications (A9): a message to one person, and announcements."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from gigssy.modules.notifications.infra.staff_messages import StaffMessages
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: messages"], dependencies=[Depends(current_staff)]
)


def get_messages(request: Request) -> StaffMessages:
    messages: StaffMessages = request.app.state.notifications.staff_messages()
    return messages


Messages = Annotated[StaffMessages, Depends(get_messages)]
Role = Literal["freelancer", "client"]
City = Annotated[str | None, Query(pattern=r"^[A-Z]{3}$")]


def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can write to people")
    return staff


class _Text(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(..., min_length=3, max_length=80)
    body: str = Field(..., min_length=10, max_length=600)


class StaffMessageBody(_Text):
    pass


class StaffMessageOut(BaseModel):
    message_id: uuid.UUID
    title: str
    body: str
    created_at: datetime
    read_at: datetime | None


@admin_router.get("/users/{user_id}/messages", response_model=list[StaffMessageOut])
def messages_of(user_id: uuid.UUID, staff: CurrentStaff, messages: Messages) -> Any:
    """Admin only. What staff wrote to this person; read ones go after 90 days."""
    _admin(staff)
    return messages.sent_to(user_id)


@admin_router.post("/users/{user_id}/messages", status_code=204)
def write_to_person(
    user_id: uuid.UUID, body: StaffMessageBody, staff: CurrentStaff, messages: Messages
) -> None:
    """Admin only, audited (the title). Goes to their inbox at once, with a push if they allow
    it. 409 = the account is erased or being erased."""
    s = _admin(staff)
    messages.write_to(s.user_id, user_id, body.title, body.body, s.ip)


class AnnouncementBody(_Text):
    city_code: str | None = Field(None, pattern=r"^[A-Z]{3}$", description="None = every city")
    role: Role | None = Field(None, description="None = workers and clients")
    push: bool = Field(False, description="Also buzz the phones, outside people's quiet hours")


class AnnouncementOut(BaseModel):
    announcement_id: uuid.UUID
    title: str
    body: str
    city_code: str | None
    city_name: str | None
    role: Role | None
    push: bool
    status: Literal["requested", "sending", "sent", "rejected", "stopped"]
    requested_by: uuid.UUID
    requested_by_name: str | None
    requested_at: datetime
    decided_by: uuid.UUID | None
    decided_by_name: str | None
    decided_at: datetime | None
    people: int = Field(description="Told so far")
    finished_at: datetime | None


class AudienceOut(BaseModel):
    people: int


class AnnouncementAsked(BaseModel):
    announcement_id: uuid.UUID


class DecisionBody(BaseModel):
    approve: bool


@admin_router.get("/announcements", response_model=list[AnnouncementOut])
def list_announcements(
    staff: CurrentStaff,
    messages: Messages,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Any:
    """Admin only, newest first."""
    _admin(staff)
    return messages.list(limit, offset)


@admin_router.get("/announcements/audience", response_model=AudienceOut)
def audience(
    staff: CurrentStaff, messages: Messages, city_code: City = None, role: Role | None = None
) -> AudienceOut:
    """Admin only. How many active accounts it would reach."""
    _admin(staff)
    return AudienceOut(people=messages.audience_size(city_code, role))


@admin_router.post("/announcements", status_code=201, response_model=AnnouncementAsked)
def ask_announcement(
    body: AnnouncementBody, staff: CurrentStaff, messages: Messages
) -> AnnouncementAsked:
    """Step 1 of 2, admin only, audited. Nothing is sent until another admin approves."""
    s = _admin(staff)
    return AnnouncementAsked(
        announcement_id=messages.ask(
            s.user_id, body.title, body.body, body.city_code, body.role, body.push, s.ip
        )
    )


@admin_router.post("/announcements/{announcement_id}/decision", status_code=204)
def decide_announcement(
    announcement_id: uuid.UUID, body: DecisionBody, staff: CurrentStaff, messages: Messages
) -> None:
    """Step 2 of 2. Approve: another admin than the writer, at most 2 a day (409). Reject: any
    admin, the writer too. The worker then sends it, up to 300 people a minute with a push."""
    s = _admin(staff)
    messages.decide(s.user_id, announcement_id, body.approve, s.ip)


@admin_router.post("/announcements/{announcement_id}/stop", status_code=204)
def stop_announcement(announcement_id: uuid.UUID, staff: CurrentStaff, messages: Messages) -> None:
    """Any admin, while it is being sent: nobody else gets it."""
    s = _admin(staff)
    messages.stop(s.user_id, announcement_id, s.ip)
