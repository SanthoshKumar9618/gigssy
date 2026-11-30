"""Payments FastAPI endpoints (doc 3 API surface): unlock orders, status polling, webhooks.

The app's "payment succeeded" callback is never trusted. It only starts polling
``GET /v1/unlocks/{order_id}``; the unlock is granted by the signed webhook (BR-07).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field

from gigssy.modules.payments.application.unlocks import UnlockOrderResult
from gigssy.modules.payments.infra.wiring import PaymentsServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import new_id

router = APIRouter(tags=["payments"])


def get_payments(request: Request) -> PaymentsServices:
    services: PaymentsServices = request.app.state.payments
    return services


Payments = Annotated[PaymentsServices, Depends(get_payments)]


class CreateUnlockBody(BaseModel):
    application_id: uuid.UUID


class CreateBoostBody(BaseModel):
    job_id: uuid.UUID
    tier: str = Field(..., pattern=r"^(urgent|wide)$")


class UnlockOut(BaseModel):
    order_id: uuid.UUID
    application_id: uuid.UUID
    gateway: str
    gateway_order_id: str = Field(description="Pass to the gateway checkout")
    amount_paise: int
    currency: str
    status: str = Field(description="created | paid | expired")
    unlocked: bool = Field(description="True once the signed webhook granted the unlock")

    @classmethod
    def of(cls, r: UnlockOrderResult) -> UnlockOut:
        return cls(**r.__dict__)


@router.post("/unlocks", status_code=201, response_model=UnlockOut)
def create_unlock_order(
    body: CreateUnlockBody,
    user_id: CurrentUser,
    payments: Payments,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> UnlockOut:
    """Accepted freelancer only. Same Idempotency-Key (or a second tap) -> the same order."""
    key = idempotency_key or str(new_id())
    return UnlockOut.of(payments.create_unlock()(user_id, body.application_id, key))


@router.get("/unlocks/{order_id}", response_model=UnlockOut)
def get_unlock_status(order_id: uuid.UUID, user_id: CurrentUser, payments: Payments) -> UnlockOut:
    """Poll every 2 s for up to 30 s after checkout, then show "payment pending" (doc 3)."""
    return UnlockOut.of(payments.get_unlock()(user_id, order_id))


@router.post("/boosts", status_code=201)
def create_boost_order(body: CreateBoostBody) -> dict[str, object]:
    """Boosts / URGENT listing (BR-18) are Phase 5 (B5); still a stub."""
    return {"order_id": str(new_id()), "job_id": str(body.job_id), "tier": body.tier}


@router.post("/webhooks/{provider}")
async def payment_webhook(
    provider: str,
    request: Request,
    payments: Payments,
    x_razorpay_signature: Annotated[str, Header()] = "",
) -> dict[str, str]:
    """Signed gateway webhook. Bad signature -> 400 (logged). Duplicates -> 200, no effect.

    Reads the RAW body: the signature is over the exact bytes, so parsing JSON first and
    re-serialising would break verification.
    """
    body = await request.body()
    outcome = payments.handle_webhook()(provider, body, x_razorpay_signature)
    return {"provider": provider, "status": outcome}
