"""Payments FastAPI endpoints (doc 3 API surface): unlock orders, status polling, webhooks.

The app's "payment succeeded" callback is never trusted. It only starts polling
``GET /v1/unlocks/{order_id}``; the unlock is granted by the signed webhook (BR-07).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field

from gigssy.modules.payments.application.boosts import BoostOrderResult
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


@router.post("/unlocks/credit", status_code=201, response_model=UnlockOut)
def unlock_with_credit(
    body: CreateUnlockBody,
    user_id: CurrentUser,
    payments: Payments,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> UnlockOut:
    """F5.5: use one free unlock (earned by a referral) instead of paying. Unlocked at once:
    ``status`` 'paid', ``gateway`` 'credit', ``unlocked`` true. 409 ``NO_UNLOCK_CREDIT`` when
    none are left, ``PAYMENT_PENDING`` while a gateway payment for it may still land."""
    key = idempotency_key or str(new_id())
    return UnlockOut.of(payments.unlock_with_credit()(user_id, body.application_id, key))


class ReferralOut(BaseModel):
    code: str = Field(description="My code to share")
    invited: int = Field(description="People who entered my code")
    qualified: int = Field(description="... of whom finished a first gig (each gave me a credit)")
    credits_available: int = Field(description="Free unlocks I can use now")
    credits_used: int
    referred_by_code: str | None = Field(description="The code I entered, if any")
    can_enter_code: bool
    enter_code_until: datetime | None = Field(description="Last moment to enter a code")


class EnterReferralBody(BaseModel):
    code: str = Field(..., min_length=4, max_length=20)


@router.get("/me/referral", response_model=ReferralOut)
def my_referral(user_id: CurrentUser, payments: Payments) -> ReferralOut:
    """My code (made on first view), how many people it brought, and my free unlocks."""
    return ReferralOut(**payments.referrals().summary(user_id).__dict__)


@router.post("/me/referral", response_model=ReferralOut)
def enter_referral_code(
    body: EnterReferralBody, user_id: CurrentUser, payments: Payments
) -> ReferralOut:
    """Enter a friend's code: once, within 7 days of joining, before the first finished gig.
    Both people get a free unlock when this person finishes their first gig (worker or
    client). Errors: ``REFERRAL_CODE_UNKNOWN``, ``REFERRAL_OWN_CODE``, ``REFERRAL_ALREADY_SET``,
    ``REFERRAL_TOO_LATE``."""
    return ReferralOut(**payments.referrals().enter_code(user_id, body.code).__dict__)


class BoostOut(BaseModel):
    order_id: uuid.UUID
    job_id: uuid.UUID
    tier: str
    gateway: str
    gateway_order_id: str = Field(description="Pass to the gateway checkout")
    amount_paise: int
    currency: str
    status: str = Field(description="created | paid | expired | refunded")
    active: bool = Field(description="True while the paid boost is running")

    @classmethod
    def of(cls, r: BoostOrderResult) -> BoostOut:
        return cls(**r.__dict__)


@router.post("/boosts", status_code=201, response_model=BoostOut)
def create_boost_order(
    body: CreateBoostBody,
    user_id: CurrentUser,
    payments: Payments,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> BoostOut:
    """The job's client buys a boost (BR-18). ``urgent``: job must start within 24 h; the
    job shows URGENT until it starts. ``wide``: alerts reach freelancers 5 km further, for
    24 h. Granted only by the signed webhook; poll ``GET /v1/boosts/{order_id}``."""
    key = idempotency_key or str(new_id())
    return BoostOut.of(payments.create_boost()(user_id, body.job_id, body.tier, key))


@router.get("/boosts/{order_id}", response_model=BoostOut)
def get_boost_status(order_id: uuid.UUID, user_id: CurrentUser, payments: Payments) -> BoostOut:
    """Poll after checkout, like unlocks."""
    return BoostOut.of(payments.get_boost()(user_id, order_id))


class BoostOptionOut(BaseModel):
    tier: str = Field(description="urgent | wide")
    price_paise: int | None = Field(description="None = no price set for this category yet")
    available: bool = Field(description="Can be bought now (a pending order is resumed)")
    reason: str | None = Field(
        description="Why not: active | pending | not_open | starts_too_late | too_short | no_price"
    )
    active_until: datetime | None
    pending_order_id: uuid.UUID | None


class BoostOptionsOut(BaseModel):
    job_id: uuid.UUID
    options: list[BoostOptionOut]


@router.get("/jobs/{job_id}/boost-options", response_model=BoostOptionsOut)
def boost_options(job_id: uuid.UUID, user_id: CurrentUser, payments: Payments) -> BoostOptionsOut:
    """The job's client only (404 for anyone else): price, whether each tier can be bought
    now and why not, a running boost's end, and an unpaid order to resume (F5.1)."""
    opts = payments.boost_options()(user_id, job_id)
    return BoostOptionsOut(job_id=job_id, options=[BoostOptionOut(**o.__dict__) for o in opts])


@router.post("/webhooks/{provider}")
async def payment_webhook(
    provider: str,
    request: Request,
    payments: Payments,
    x_razorpay_signature: Annotated[str, Header()] = "",
    x_razorpay_event_id: Annotated[str | None, Header(max_length=100)] = None,
) -> dict[str, str]:
    """Signed gateway webhook. Bad signature -> 400 (logged). Duplicates -> 200, no effect.

    Reads the RAW body: the signature is over the exact bytes, so parsing JSON first and
    re-serialising would break verification.
    """
    body = await request.body()
    # Razorpay puts the event id in a header, not in the body; it dedupes redeliveries.
    outcome = payments.handle_webhook()(
        provider, body, x_razorpay_signature, event_id=x_razorpay_event_id
    )
    return {"provider": provider, "status": outcome}
