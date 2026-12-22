"""Payments FastAPI endpoints (doc 3 API surface): unlock orders, status polling, webhooks.

The app's "payment succeeded" callback is never trusted. It only starts polling
``GET /v1/unlocks/{order_id}``; the unlock is granted by the signed webhook (BR-07).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from anyio import to_thread
from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field

from gigssy.modules.payments.application.boosts import BoostOrderResult
from gigssy.modules.payments.application.plan import PlanOrderResult, PlanStatus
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
    """Accepted freelancer only. Same Idempotency-Key (or a second tap) -> the same order.

    Worker plan on (``/v1/meta`` ``plan.unlock_model`` = ``plan``): no checkout. With plan
    access the contact is unlocked at once (``gateway`` 'plan', ``amount_paise`` 0,
    ``unlocked`` true); without it 402 ``PLAN_REQUIRED`` (send the person to the plan).
    Plan off (``per_unlock``): an order to pay at the gateway, as before."""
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
    qualified: int = Field(description="... of whom finished a first gig (each gave a reward)")
    credits_available: int = Field(description="Free unlocks I can use now")
    credits_used: int
    referred_by_code: str | None = Field(description="The code I entered, if any")
    can_enter_code: bool
    enter_code_until: datetime | None = Field(description="Last moment to enter a code")
    reward: str = Field(
        description="What a referral gives each person now: plan_days | unlock_credit"
    )
    reward_days: int = Field(description="Plan days per referral, for each person (plan_days)")
    plan_days_earned: int = Field(description="Plan days I got from referrals so far")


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
    When this person finishes their first gig (worker or client) both people get the reward:
    ``reward_days`` of plan access while the plan is on, else a free unlock. Errors:
    ``REFERRAL_CODE_UNKNOWN``, ``REFERRAL_OWN_CODE``, ``REFERRAL_ALREADY_SET``,
    ``REFERRAL_TOO_LATE``."""
    return ReferralOut(**payments.referrals().enter_code(user_id, body.code).__dict__)


# ---------------------------------------------------------------- worker plan (12 Dec 2026)
class PlanOut(BaseModel):
    unlock_model: str = Field(description="plan | per_unlock (the admin's choice)")
    active: bool = Field(description="Contacts unlock free right now")
    access_until: datetime
    days_left: int = Field(description="Whole days left, rounded up; 0 = ended")
    in_free_period: bool = Field(description="Only free days left; false once a month is paid")
    base_paise: int = Field(description="Plan price before GST")
    gst_paise: int = Field(description="GST added on top")
    total_paise: int = Field(description="What is charged: base + GST")
    gst_bps: int = Field(description="GST rate in basis points (1800 = 18%)")
    period_days: int = Field(description="Days one payment buys")
    welcome_days: int
    referral_days: int
    can_pay_now: bool = Field(description="A one-off payment can be made now")
    pay_opens_at: datetime | None = Field(description="When paying opens, if not yet")
    autopay_status: str = Field(description="none | pending | active | halted | cancelled")
    autopay_url: str | None = Field(description="Approve the mandate here (pending only)")
    autopay_amount_paise: int | None = Field(description="What auto-pay charges (active)")
    autopay_next_charge_at: datetime | None = Field(description="Next auto-pay charge (active)")
    pending_order_id: uuid.UUID | None = Field(description="An unpaid checkout to resume")

    @classmethod
    def of(cls, p: PlanStatus) -> PlanOut:
        return cls(**p.__dict__)


class PlanOrderOut(BaseModel):
    order_id: uuid.UUID
    gateway: str
    gateway_order_id: str = Field(description="Pass to the gateway checkout")
    amount_paise: int = Field(description="Total charged, GST included")
    tax_paise: int = Field(description="The GST inside amount_paise")
    currency: str
    period_days: int
    status: str = Field(description="created | paid | failed | expired | refunded")
    access_until: datetime | None = Field(description="Set once paid: access now runs to here")

    @classmethod
    def of(cls, r: PlanOrderResult) -> PlanOrderOut:
        return cls(**r.__dict__)


@router.get("/me/plan", response_model=PlanOut)
def my_plan(user_id: CurrentUser, payments: Payments) -> PlanOut:
    """My plan: free days left, price with GST, whether I can pay now, auto-pay state. The
    first call after sign-up opens the welcome days."""
    return PlanOut.of(payments.get_plan()(user_id))


@router.post("/plan/orders", status_code=201, response_model=PlanOrderOut)
def buy_plan(
    user_id: CurrentUser,
    payments: Payments,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> PlanOrderOut:
    """Pay once for ``period_days`` (added after the days left). Opens in the last 5 days or
    after access ended: 409 ``RENEW_TOO_EARLY`` before, ``AUTOPAY_ACTIVE`` with auto-pay on,
    ``PLAN_OFF`` when the admin switched the plan off. An unpaid order is handed back. Days are
    granted only by the signed webhook: poll ``GET /v1/plan/orders/{order_id}``."""
    key = idempotency_key or str(new_id())
    return PlanOrderOut.of(payments.buy_plan()(user_id, key))


@router.get("/plan/orders/{order_id}", response_model=PlanOrderOut)
def plan_order_status(
    order_id: uuid.UUID, user_id: CurrentUser, payments: Payments
) -> PlanOrderOut:
    """Poll after checkout: ``status`` 'paid' + ``access_until`` once the webhook granted it."""
    return PlanOrderOut.of(payments.get_plan_order()(user_id, order_id))


@router.post("/plan/autopay", response_model=PlanOut)
def setup_autopay(user_id: CurrentUser, payments: Payments) -> PlanOut:
    """Turn on auto-pay. The first charge is booked for when the current access (free or
    paid) ends, so nothing is charged during free days. Open ``autopay_url`` to approve the
    mandate; it turns ``active`` on the gateway's signed webhook. A second call while pending
    returns the same link. 503 ``AUTOPAY_UNAVAILABLE`` if the gateway can't do auto-pay."""
    return PlanOut.of(payments.setup_autopay()(user_id))


@router.delete("/plan/autopay", response_model=PlanOut)
def cancel_autopay(user_id: CurrentUser, payments: Payments) -> PlanOut:
    """Stop auto-pay. Days already paid for stay. 409 ``AUTOPAY_NOT_SET_UP`` if it isn't on."""
    return PlanOut.of(payments.cancel_autopay()(user_id))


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
    # S9 (D9): the handler does blocking database work, so it runs on a worker thread; on the
    # event loop it would stall every other request and chat socket in this process.
    handle = payments.handle_webhook()
    outcome = await to_thread.run_sync(
        lambda: handle(provider, body, x_razorpay_signature, event_id=x_razorpay_event_id)
    )
    return {"provider": provider, "status": outcome}
