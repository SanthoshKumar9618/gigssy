"""Staff console endpoint for Chat under ``/admin/v1/presence``: who has the app open.

Apart from the user list on purpose: the console asks again every half minute, and each look at the
user list writes an audit row because it shows phone numbers. This answer has none.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from gigssy.modules.chat.api.router import Chat
from gigssy.shared.auth import CurrentStaff, current_staff

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: users"], dependencies=[Depends(current_staff)]
)


class StaffPresenceOut(BaseModel):
    user_id: uuid.UUID
    online: bool | None = Field(description="Null for a reviewer when the person hides it")
    last_seen_at: datetime | None
    hidden: bool = Field(description="The person hides this from other people in the app")


class StaffPresencePage(BaseModel):
    online_now: int = Field(description="Everybody with the app open now")
    people: list[StaffPresenceOut] = Field(description="Nobody who never opened the app")


@admin_router.get("/presence", response_model=StaffPresencePage)
def staff_presence(
    staff: CurrentStaff,
    chat: Chat,
    user_ids: Annotated[list[uuid.UUID] | None, Query(max_length=100)] = None,
) -> StaffPresencePage:
    """An admin always gets the true answer. A reviewer sees what other people see, plus that the
    person hides it."""
    sees_all = "admin" in staff.roles
    return StaffPresencePage(
        online_now=len(chat.online_now()),
        people=[
            StaffPresenceOut(
                user_id=p.user_id,
                online=p.online if sees_all or not p.hidden else None,
                last_seen_at=p.last_seen_at if sees_all or not p.hidden else None,
                hidden=p.hidden,
            )
            for p in (chat.presence_for_staff(user_ids) if user_ids else [])
        ],
    )
