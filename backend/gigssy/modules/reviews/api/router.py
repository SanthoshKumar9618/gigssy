"""Reviews FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from gigssy.shared.kernel import new_id

router = APIRouter(tags=["reviews"])


class SubmitRatingBody(BaseModel):
    ratee_id: uuid.UUID
    stars: int = Field(..., ge=1, le=5)
    comment: str | None = Field(default=None, max_length=500)


@router.post("/jobs/{job_id}/ratings", status_code=201)
def submit_rating(job_id: uuid.UUID, body: SubmitRatingBody) -> dict[str, object]:
    return {"id": str(new_id()), "job_id": str(job_id), "stars": body.stars}


@router.get("/users/{user_id}/ratings")
def get_user_ratings(user_id: uuid.UUID) -> dict[str, object]:
    return {"user_id": str(user_id), "average": None, "count": 0, "items": []}
