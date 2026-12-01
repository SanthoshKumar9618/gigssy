"""Reviews endpoints (doc 3): rate the other side of a completed gig; see a user's ratings."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.reviews.infra.wiring import ReviewsServices
from gigssy.shared.auth import CurrentUser

router = APIRouter(tags=["reviews"])


def get_reviews(request: Request) -> ReviewsServices:
    services: ReviewsServices = request.app.state.reviews
    return services


Reviews = Annotated[ReviewsServices, Depends(get_reviews)]


class SubmitRatingBody(BaseModel):
    ratee_id: uuid.UUID
    stars: int = Field(..., ge=1, le=5)
    comment: str | None = Field(default=None, max_length=500)


class RatingOut(BaseModel):
    rating_id: uuid.UUID
    job_id: uuid.UUID
    ratee_id: uuid.UUID
    stars: int


@router.post("/jobs/{job_id}/ratings", status_code=201, response_model=RatingOut)
def submit_rating(
    job_id: uuid.UUID, body: SubmitRatingBody, user_id: CurrentUser, reviews: Reviews
) -> RatingOut:
    """BR-16: within 72 h of completion, once per person per gig, only the other side."""
    v = reviews.ratings().submit(job_id, user_id, body.ratee_id, body.stars, body.comment)
    return RatingOut(rating_id=v.rating_id, job_id=v.job_id, ratee_id=v.ratee_id, stars=v.stars)


@router.get("/jobs/{job_id}/ratings/pending")
def pending_ratings(job_id: uuid.UUID, user_id: CurrentUser, reviews: Reviews) -> dict[str, Any]:
    """Who you can still rate on this gig (empty after 72 h or once you've rated everyone)."""
    return {"ratee_ids": [str(u) for u in reviews.ratings().pending_for(job_id, user_id)]}


@router.get("/users/{user_id}/ratings")
def get_user_ratings(
    user_id: uuid.UUID,
    _viewer: CurrentUser,
    reviews: Reviews,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> dict[str, object]:
    avg, count = reviews.ratings().summary(user_id)
    return {
        "user_id": str(user_id),
        "average": avg,
        "count": count,
        "items": reviews.ratings().received(user_id, limit),
    }
