"""Payments FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Header, Request
from pydantic import BaseModel, Field

from gigssy.shared.kernel import new_id

router = APIRouter(tags=["payments"])


class CreateUnlockBody(BaseModel):
    application_id: uuid.UUID


class CreateBoostBody(BaseModel):
    job_id: uuid.UUID
    tier: str = Field(..., pattern=r"^(urgent|wide)$")


@router.post("/unlocks", status_code=201)
def create_unlock_order(body: CreateUnlockBody) -> dict[str, object]:
    return {
        "order_id": str(new_id()),
        "application_id": str(body.application_id),
        "status": "created",
        "amount_paise": 2900,
        "currency": "INR",
    }


@router.get("/unlocks/{unlock_id}")
def get_unlock_status(unlock_id: uuid.UUID) -> dict[str, str]:
    return {"id": str(unlock_id), "status": "pending"}


@router.post("/boosts", status_code=201)
def create_boost_order(body: CreateBoostBody) -> dict[str, object]:
    return {"order_id": str(new_id()), "job_id": str(body.job_id), "tier": body.tier}


@router.post("/webhooks/{provider}")
async def payment_webhook(
    provider: str,
    request: Request,
    x_razorpay_signature: str = Header(default=""),
) -> dict[str, str]:
    _ = await request.body()
    return {"provider": provider, "status": "accepted"}
