"""Payments FastAPI endpoints (doc 3 API surface): contacts, plans, boosts, webhooks.

The app's "payment succeeded" callback is never trusted. It only starts polling the order;
what was bought is granted by the signed webhook (BR-07).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal, Self

from anyio import to_thread
from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.payments.application.boosts import BoostOrderResult
from gigssy.modules.payments.application.plan import PlanOrderResult, PlanStatus, gst_inside
from gigssy.modules.payments.application.unlocks import UnlockOrderResult
from gigssy.modules.payments.infra.my_payments import MyPayment
from gigssy.modules.payments.infra.wiring import PaymentsServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import new_id
from gigssy.shared.months import MONTH_PATTERN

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
    gateway_order_id: str
    amount_paise: int = Field(description="0: opening a contact is free")
    currency: str
    status: str = Field(description="paid; an old fee order can be created | expired | refunded")
    unlocked: bool = Field(description="True when the contact is open")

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
    """Open the client's contact: accepted freelancer only, free and at once (``gateway``
    'plan', ``amount_paise`` 0, ``unlocked`` true), also when the worker's plan has ended since
    they applied. Same Idempotency-Key -> the same answer."""
    key = idempotency_key or str(new_id())
    return UnlockOut.of(payments.create_unlock()(user_id, body.application_id, key))


@router.get("/unlocks/{order_id}", response_model=UnlockOut)
def get_unlock_status(order_id: uuid.UUID, user_id: CurrentUser, payments: Payments) -> UnlockOut:
    """How one contact order stands (mine only)."""
    return UnlockOut.of(payments.get_unlock()(user_id, order_id))


class ReferralOut(BaseModel):
    code: str = Field(description="My code to share")
    invited: int = Field(description="People who entered my code")
    qualified: int = Field(description="... whose ID was approved: each gave a reward")
    referred_by_code: str | None = Field(description="The code I entered, if any")
    can_enter_code: bool
    enter_code_until: datetime | None = Field(description="Last moment to enter a code")
    reward_days: int = Field(description="Plan days per referral, for each person")
    plan_days_earned: int = Field(description="Plan days I got from referrals so far")


class EnterReferralBody(BaseModel):
    code: str = Field(..., min_length=4, max_length=20)


@router.get("/me/referral", response_model=ReferralOut)
def my_referral(user_id: CurrentUser, payments: Payments) -> ReferralOut:
    """My code (made on first view), how many people it brought, and the days earned."""
    return ReferralOut(**payments.referrals().summary(user_id).__dict__)


@router.post("/me/referral", response_model=ReferralOut)
def enter_referral_code(
    body: EnterReferralBody, user_id: CurrentUser, payments: Payments
) -> ReferralOut:
    """Enter a friend's code: once, within 7 days of joining, before the first finished gig.
    When this person's ID is approved (or was already) both get ``reward_days`` of plan
    access, at most 12 rewards a year each. Errors:
    ``REFERRAL_CODE_UNKNOWN``, ``REFERRAL_OWN_CODE``, ``REFERRAL_ALREADY_SET``,
    ``REFERRAL_TOO_LATE``."""
    return ReferralOut(**payments.referrals().enter_code(user_id, body.code).__dict__)


# ---------------------------------------------------------------- worker plan (12 Dec 2026)
PlanCode = Literal["month", "half_year", "year"]


class PlanOptionOut(BaseModel):
    code: PlanCode
    period_days: int = Field(description="Days one payment buys")
    price_paise: int = Field(description="What is charged, GST included")
    gst_paise: int = Field(description="The GST inside price_paise")


class PlanOut(BaseModel):
    active: bool = Field(description="Can apply to gigs right now")
    access_until: datetime
    days_left: int = Field(description="Whole days left, rounded up; 0 = ended")
    in_free_period: bool = Field(description="Only free days left; false once a month is paid")
    options: list[PlanOptionOut] = Field(description="The plans on offer, shortest first")
    gst_bps: int = Field(description="GST rate in basis points (1800 = 18%)")
    welcome_days: int
    referral_days: int
    can_pay_now: bool = Field(description="False only with auto-pay on")
    autopay_status: str = Field(description="none | pending | active | halted | cancelled")
    autopay_url: str | None = Field(description="Approve the mandate here (pending only)")
    autopay_amount_paise: int | None = Field(description="What auto-pay charges (active)")
    autopay_next_charge_at: datetime | None = Field(description="Next auto-pay charge (active)")
    pending_order_id: uuid.UUID | None = Field(description="An unpaid checkout to resume")
    autopay_available: bool = Field(description="Auto-pay can be set up now; hide it if not")

    @classmethod
    def of(cls, p: PlanStatus, payments: PaymentsServices) -> PlanOut:
        options = [
            PlanOptionOut(**o.__dict__, gst_paise=gst_inside(o.price_paise, p.gst_bps))
            for o in p.options
        ]
        rest = {k: v for k, v in p.__dict__.items() if k != "options"}
        return cls(**rest, options=options, autopay_available=payments.autopay_available)


class BuyPlanBody(BaseModel):
    plan: PlanCode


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
    payment_session_id: str | None = Field(
        None, description="Opens the checkout (cashfree). Null: nothing to pay, or not needed"
    )

    @classmethod
    def of(cls, r: PlanOrderResult) -> PlanOrderOut:
        return cls(**r.__dict__)


@router.get("/me/plan", response_model=PlanOut)
def my_plan(user_id: CurrentUser, payments: Payments) -> PlanOut:
    """My plan: free days left, price with GST, whether I can pay now, auto-pay state. The
    first call after sign-up opens the welcome days."""
    return PlanOut.of(payments.get_plan()(user_id), payments)


@router.post("/plan/orders", status_code=201, response_model=PlanOrderOut)
def buy_plan(
    body: BuyPlanBody,
    user_id: CurrentUser,
    payments: Payments,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> PlanOrderOut:
    """Pay once for a plan, any time: its days are added after the days left. An unpaid order
    for the same plan is handed back; choosing another plan closes it. A key whose order has
    since expired returns that order (``status`` 'expired'): ask again with a new key. 409
    ``AUTOPAY_ACTIVE`` with auto-pay on, ``PLAN_CHANGED`` when two plans were chosen at once.
    Days are granted only by the signed webhook: poll ``GET /v1/plan/orders/{order_id}``."""
    key = idempotency_key or str(new_id())
    return PlanOrderOut.of(payments.buy_plan()(user_id, body.plan, key))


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
    returns the same link. 503 ``AUTOPAY_UNAVAILABLE`` if it is switched off
    or the gateway can't do it (``autopay_available``)."""
    return PlanOut.of(payments.setup_autopay()(user_id), payments)


@router.delete("/plan/autopay", response_model=PlanOut)
def cancel_autopay(user_id: CurrentUser, payments: Payments) -> PlanOut:
    """Stop auto-pay. Days already paid for stay. 409 ``AUTOPAY_NOT_SET_UP`` if it isn't on."""
    return PlanOut.of(payments.cancel_autopay()(user_id), payments)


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
    payment_session_id: str | None = Field(
        None, description="Opens the checkout (cashfree). Null: nothing to pay, or not needed"
    )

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
        description="Why not: active | pending | not_open | hidden | invite_only | "
        "starts_too_late | too_short | no_price"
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


# ---------------------------------------------------------------- my money (6.6)
RefundState = Literal["on_the_way", "delayed", "refunded"]


class MoneyLineOut(BaseModel):
    payment_id: uuid.UUID
    refund_id: uuid.UUID | None = Field(description="Set when the line is a refund")
    kind: str = Field(description="unlock | boost | subscription")
    gig_title: str | None
    amount_paise: int
    at: datetime
    status: Literal["paid", "on_the_way", "delayed", "refunded"]
    reason: str | None = Field(
        description="Refunds only: client_cancelled | no_show | duplicate | goodwill | other"
    )


class MyMoneyOut(BaseModel):
    month: str = Field(description="YYYY-MM, a month in India")
    first_month: str | None = Field(description="Month of the first payment, if any")
    items: list[MoneyLineOut] = Field(description="Payments and refunds, newest first")
    fees_paise: int = Field(description="Paid in this month, less what of it was refunded")


class RefundLineOut(BaseModel):
    refund_id: uuid.UUID
    amount_paise: int
    reason: str
    status: RefundState
    decided_at: datetime
    refunded_at: datetime | None = Field(description="When the gateway sent it back")


class MyPaymentOut(BaseModel):
    payment_id: uuid.UUID
    kind: str
    job_id: uuid.UUID | None
    gig_title: str | None
    amount_paise: int
    tax_paise: int | None = Field(description="GST inside the amount")
    gstin: str | None = Field(description="Gigssy's GST number, once the admin entered it")
    paid_at: datetime
    reference: str | None = Field(description="The gateway's order id")
    refunds: list[RefundLineOut]

    @classmethod
    def of(cls, p: MyPayment, **more: Any) -> Self:
        refunds = [RefundLineOut(**r.__dict__) for r in p.refunds]
        return cls(**{**p.__dict__, "refunds": refunds, **more})


@router.get("/me/payments", response_model=MyMoneyOut)
def my_payments(
    user_id: CurrentUser,
    payments: Payments,
    month: Annotated[
        str | None, Query(pattern=MONTH_PATTERN, description="YYYY-MM; leave out for this month")
    ] = None,
) -> MyMoneyOut:
    """What I paid Gigssy and got back in a month. Free unlocks are not payments."""
    m = payments.my_money(user_id, month)
    return MyMoneyOut(**{**m.__dict__, "items": [MoneyLineOut(**i.__dict__) for i in m.items]})


@router.get("/me/payments/{payment_id}", response_model=MyPaymentOut)
def my_payment(payment_id: uuid.UUID, user_id: CurrentUser, payments: Payments) -> MyPaymentOut:
    """One payment and its refunds. 404 for anybody else's."""
    return MyPaymentOut.of(payments.my_payment(user_id, payment_id))


@router.post("/webhooks/{provider}")
async def payment_webhook(
    provider: str,
    request: Request,
    payments: Payments,
    x_razorpay_signature: Annotated[str, Header()] = "",
    x_razorpay_event_id: Annotated[str | None, Header(max_length=100)] = None,
    x_webhook_signature: Annotated[str, Header(description="Cashfree")] = "",
    x_webhook_timestamp: Annotated[str, Header(max_length=40, description="Cashfree")] = "",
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
    signature = x_webhook_signature if provider == "cashfree" else x_razorpay_signature
    outcome = await to_thread.run_sync(
        lambda: handle(
            provider, body, signature, event_id=x_razorpay_event_id, timestamp=x_webhook_timestamp
        )
    )
    return {"provider": provider, "status": outcome}
