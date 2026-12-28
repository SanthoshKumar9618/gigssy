"""Staff decide about a rating (redesign 6.10). The list is ``GET /admin/v1/feedback`` (Admin)."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from gigssy.modules.reviews.api.router import Reviews
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: reviews"], dependencies=[Depends(current_staff)]
)


class ModerateBody(BaseModel):
    decision: Literal["kept", "comment_hidden", "hidden"]
    note: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


class ModeratedOut(BaseModel):
    rating_id: uuid.UUID
    decision: Literal["kept", "comment_hidden", "hidden"]


@admin_router.put("/ratings/{rating_id}/moderation", response_model=ModeratedOut)
def moderate_rating(
    rating_id: uuid.UUID, body: ModerateBody, staff: CurrentStaff, reviews: Reviews
) -> ModeratedOut:
    """Admin only, audited, and can be changed later. ``comment_hidden``: the stars still count;
    ``hidden``: not shown and not counted. Nobody can edit the words. 403 = the admin gave or got
    this rating."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can hide a rating")
    reviews.moderate()(staff.user_id, rating_id, body.decision, body.note, staff.ip)
    return ModeratedOut(rating_id=rating_id, decision=body.decision)
