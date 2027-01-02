"""Staff console endpoints for Payments under ``/admin/v1`` (doc 10, Phase 3 admin):
orders, unlocks per user, refunds (two-person rule), webhook log, ledger check.

Viewing is for any staff member; every money action (request / approve / reject / retry a
refund) is admin-only and written to the audit log in the same transaction.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.payments.api.router import MyPaymentOut, PlanOptionOut
from gigssy.modules.payments.application.plan import gst_inside
from gigssy.modules.payments.application.refunds import RefundView
from gigssy.modules.payments.infra.wiring import PaymentsServices
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden, NotFound
from gigssy.shared.meta_cache import forget_public_meta

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: payments"], dependencies=[Depends(current_staff)]
)


def get_payments(request: Request) -> PaymentsServices:
    services: PaymentsServices = request.app.state.payments
    return services


Payments = Annotated[PaymentsServices, Depends(get_payments)]
Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0, description="Rows to skip: the next page")]


def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can do this (prices, categories, plan, refunds)")
    return staff


class RefundRequestBody(BaseModel):
    payment_id: uuid.UUID
    amount_paise: int = Field(..., gt=0)
    reason: str = Field(..., examples=["goodwill"])
    note: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


class RefundOut(BaseModel):
    refund_id: uuid.UUID
    status: str

    @classmethod
    def of(cls, v: RefundView) -> RefundOut:
        return cls(refund_id=v.refund_id, status=v.status)


class LedgerCheckOut(BaseModel):
    checked_at: datetime
    unbalanced_txns: int
    examples: list[dict[str, Any]]
    account_net_paise: dict[str, int]


@admin_router.get("/orders")
def list_orders(
    payments: Payments,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    user_id: uuid.UUID | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> list[dict[str, Any]]:
    """Newest first."""
    return payments.admin_read.orders(status, user_id, limit, offset)


class OrderCheckOut(BaseModel):
    outcome: str = Field(
        description="not_paid | unlocked | boosted | plan_paid | duplicate (already applied), or "
        "why the money goes back: amount_mismatch, duplicate_paid, refund_scheduled, ..."
    )


@admin_router.post("/orders/{order_id}/check", response_model=OrderCheckOut)
def check_order(order_id: uuid.UUID, staff: CurrentStaff, payments: Payments) -> OrderCheckOut:
    """Admin only, audited (A8): ask the payment company about this order now. Paid = what was
    bought opens at once. 409 = already paid or closed; 503 = the company didn't answer."""
    s = _admin(staff)
    return OrderCheckOut(outcome=payments.check_order()(s.user_id, order_id, s.ip))


class StaffReceiptOut(MyPaymentOut):
    user_id: uuid.UUID
    user_name: str | None


@admin_router.get("/payments/{payment_id}/receipt", response_model=StaffReceiptOut)
def payment_receipt(payment_id: uuid.UUID, payments: Payments) -> StaffReceiptOut:
    """The same receipt the person sees in the app, for the console to print or save as PDF."""
    payer = payments.admin_read.payer(payment_id)
    if payer is None:
        raise NotFound("payment")
    return StaffReceiptOut.of(payments.my_payment(payer["user_id"], payment_id), **payer)


@admin_router.get("/unlocks")
def list_unlocks(user_id: uuid.UUID, payments: Payments, limit: Limit = 50) -> list[dict[str, Any]]:
    """User detail page: what this freelancer paid to unlock."""
    return payments.admin_read.unlocks_of(user_id, limit)


@admin_router.get("/refunds")
def list_refunds(
    payments: Payments,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> list[dict[str, Any]]:
    """``?status=requested`` = waiting for a second admin; ``?status=failed`` = admin queue."""
    return payments.admin_read.refunds(status, limit, offset)


@admin_router.post("/refunds", status_code=201, response_model=RefundOut)
def request_refund(body: RefundRequestBody, staff: CurrentStaff, payments: Payments) -> RefundOut:
    """Step 1 of 2. A different admin must approve before any money moves."""
    s = _admin(staff)
    return RefundOut.of(
        payments.manual_refunds().request(
            s.user_id, body.payment_id, body.amount_paise, body.reason, body.note, s.ip
        )
    )


@admin_router.post("/refunds/{refund_id}/approve", response_model=RefundOut)
def approve_refund(refund_id: uuid.UUID, staff: CurrentStaff, payments: Payments) -> RefundOut:
    """Step 2 of 2 (two-person rule). The worker then sends it to the gateway."""
    s = _admin(staff)
    return RefundOut.of(payments.manual_refunds().decide(s.user_id, refund_id, True, s.ip))


@admin_router.post("/refunds/{refund_id}/reject", response_model=RefundOut)
def reject_refund(refund_id: uuid.UUID, staff: CurrentStaff, payments: Payments) -> RefundOut:
    s = _admin(staff)
    return RefundOut.of(payments.manual_refunds().decide(s.user_id, refund_id, False, s.ip))


@admin_router.post("/refunds/{refund_id}/retry", response_model=RefundOut)
def retry_refund(refund_id: uuid.UUID, staff: CurrentStaff, payments: Payments) -> RefundOut:
    """Admin refund queue: a refund that failed 5 times goes back to the worker."""
    s = _admin(staff)
    return RefundOut.of(payments.manual_refunds().retry(s.user_id, refund_id, s.ip))


# ---------------------------------------------------------------- prices (B5)
class PriceChangeBody(BaseModel):
    kind: str = Field(..., pattern=r"^(boost_urgent|boost_wide)$")
    amount_paise: int = Field(..., ge=100, le=100_000, examples=[3900])
    category_code: str | None = Field(
        None, pattern=r"^[a-z_]{2,32}$", description="Leave empty to set every category"
    )
    starts_at: datetime | None = Field(None, description="Empty = now; at most 90 days ahead")
    reason: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


class PriceChangeOut(BaseModel):
    kind: str
    categories: list[str]
    amount_paise: int
    starts_at: datetime


class PriceCancelBody(BaseModel):
    kind: str = Field(..., pattern=r"^(boost_urgent|boost_wide)$")
    category_code: str = Field(..., pattern=r"^[a-z_]{2,32}$")
    reason: str = Field(..., min_length=5, max_length=300)


class PriceEntryOut(BaseModel):
    amount_paise: int
    valid_from: datetime
    valid_to: datetime | None = Field(description="Set when a scheduled change ends this price")


class PriceItemOut(BaseModel):
    kind: str = Field(description="boost_urgent | boost_wide")
    category: str
    current: PriceEntryOut | None = Field(description="In force now; None = not priced yet")
    scheduled: PriceEntryOut | None = Field(description="The next change, not started yet")


@admin_router.get("/prices", response_model=list[PriceItemOut])
def list_prices(payments: Payments) -> list[dict[str, Any]]:
    """Per kind and category: the price in force now and the next scheduled change."""
    return payments.manage_prices().list()


@admin_router.post("/prices", status_code=201, response_model=PriceChangeOut)
def change_price(
    body: PriceChangeBody, staff: CurrentStaff, payments: Payments, request: Request
) -> PriceChangeOut:
    """Admin only. Ends the current price and starts the new one (now or scheduled).
    Past orders keep the price they were charged. Audited as ``price.change``."""
    s = _admin(staff)
    r = payments.manage_prices().change(
        s.user_id,
        body.kind,
        body.amount_paise,
        body.reason,
        category=body.category_code,
        starts_at=body.starts_at,
        ip=s.ip,
    )
    forget_public_meta(request)  # S8: the app sees a price that starts now at once
    return PriceChangeOut(
        kind=r.kind, categories=r.categories, amount_paise=r.amount_paise, starts_at=r.starts_at
    )


@admin_router.post("/prices/cancel-scheduled", status_code=204)
def cancel_scheduled_price(
    body: PriceCancelBody, staff: CurrentStaff, payments: Payments, request: Request
) -> None:
    """Admin only. Drop a change that has not started; the current price runs on."""
    s = _admin(staff)
    payments.manage_prices().cancel_scheduled(
        s.user_id, body.kind, body.category_code, body.reason, s.ip
    )
    forget_public_meta(request)


# ---------------------------------------------------------------- categories (11 Dec 2026)
class CategoryOut(BaseModel):
    code: str
    name: str
    requires_police_check: bool
    is_active: bool = Field(description="Off = hidden in the app, no new gigs")
    sort_order: int
    boost_urgent_paise: int | None = Field(description="Boost price in force now")
    boost_wide_paise: int | None
    open_jobs: int = Field(description="Gigs open, filled or in progress in this category")


class CategoryCreateBody(BaseModel):
    code: str = Field(..., pattern=r"^[a-z_]{2,32}$", examples=["lifeguard"])
    name: str = Field(..., min_length=2, max_length=60, examples=["Lifeguard (swimming pools)"])
    requires_police_check: bool = False
    sort_order: int = Field(100, ge=0, le=1000, description="Lower shows first; Other is 99")
    boost_urgent_paise: int | None = Field(None, ge=100, le=100_000, description="Empty = ₹49")
    boost_wide_paise: int | None = Field(None, ge=100, le=100_000, description="Empty = ₹29")
    reason: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


class CategoryUpdateBody(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=60)
    requires_police_check: bool | None = None
    is_active: bool | None = None
    sort_order: int | None = Field(None, ge=0, le=1000)
    reason: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


@admin_router.get("/categories", response_model=list[CategoryOut])
def list_categories(payments: Payments) -> list[CategoryOut]:
    """Every category (on and off) with its prices now and how many gigs are running."""
    return [CategoryOut(**c.__dict__) for c in payments.manage_categories().list()]


@admin_router.post("/categories", status_code=201, response_model=CategoryOut)
def create_category(
    body: CategoryCreateBody, staff: CurrentStaff, payments: Payments, request: Request
) -> CategoryOut:
    """Admin only. A new category is created WITH its boost prices. Audited as ``category.create``.
    Errors: ``CATEGORY_EXISTS`` (code or name), ``INVALID_CATEGORY``, ``INVALID_PRICE``."""
    s = _admin(staff)
    row = payments.manage_categories().create(
        s.user_id,
        body.code,
        body.name,
        body.requires_police_check,
        body.reason,
        sort_order=body.sort_order,
        boost_urgent_paise=body.boost_urgent_paise,
        boost_wide_paise=body.boost_wide_paise,
        ip=s.ip,
    )
    forget_public_meta(request)
    return CategoryOut(**row.__dict__)


@admin_router.patch("/categories/{code}", response_model=CategoryOut)
def update_category(
    code: str, body: CategoryUpdateBody, staff: CurrentStaff, payments: Payments, request: Request
) -> CategoryOut:
    """Admin only. Rename, change the police-check rule, turn on/off, reorder. The code never
    changes and a category is never deleted. Off: hidden in the app and no new gigs; running
    gigs continue. ``other`` can't be turned off. Audited as ``category.update``.
    A police-check change reaches the apply check within 5 minutes (cache)."""
    s = _admin(staff)
    row = payments.manage_categories().update(
        s.user_id,
        code,
        body.reason,
        name=body.name,
        requires_police_check=body.requires_police_check,
        is_active=body.is_active,
        sort_order=body.sort_order,
        ip=s.ip,
    )
    forget_public_meta(request)
    return CategoryOut(**row.__dict__)


@admin_router.get("/webhooks")
def list_webhooks(
    payments: Payments, only_problems: bool = False, limit: Limit = 50, offset: Offset = 0
) -> list[dict[str, Any]]:
    """Webhook log: bad signatures, unknown orders, amount mismatches show up here."""
    return payments.admin_read.webhooks(only_problems, limit, offset)


@admin_router.get("/ledger/check", response_model=LedgerCheckOut)
def ledger_check(payments: Payments) -> LedgerCheckOut:
    """The nightly check, on demand: debits must equal credits in every transaction."""
    from datetime import UTC

    bad = payments.admin_read.unbalanced()
    return LedgerCheckOut(
        checked_at=datetime.now(UTC),
        unbalanced_txns=len(bad),
        examples=bad[:10],
        account_net_paise=payments.admin_read.ledger_totals(),
    )


# ---------------------------------------------------------------- worker plan (12 Dec 2026)
class PlanSettingsOut(BaseModel):
    options: list[PlanOptionOut]
    gst_bps: int = Field(description="GST rate, basis points (1800 = 18%), inside the prices")
    gstin: str | None = Field(description="Gigssy's GST number, printed on receipts")
    welcome_days: int = Field(description="Free days for a new account")
    referral_days: int = Field(description="Free days for each person when a referral counts")
    updated_at: datetime | None
    stats: dict[str, int] = Field(
        description="with_access, paying, autopay_active, autopay_halted, paid_30d, "
        "revenue_30d_paise, referral_grants_30d"
    )


class PlanSettingsBody(BaseModel):
    month_paise: int | None = Field(None, ge=100, le=1_000_000, description="GST included")
    half_year_paise: int | None = Field(None, ge=100, le=1_000_000, description="GST included")
    year_paise: int | None = Field(None, ge=100, le=1_000_000, description="GST included")
    gst_bps: int | None = Field(None, ge=0, le=2_800)
    gstin: str | None = Field(None, max_length=15, description="'' removes it")
    welcome_days: int | None = Field(None, ge=0, le=366)
    referral_days: int | None = Field(None, ge=0, le=366)
    reason: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


class PlanGrantBody(BaseModel):
    days: int = Field(..., ge=1, le=90)
    reason: str = Field(..., min_length=5, max_length=300, description="Kept in the audit log")


class UserPlanOut(BaseModel):
    user_id: uuid.UUID
    active: bool
    access_until: datetime
    days_left: int
    in_free_period: bool
    autopay_status: str
    autopay_next_charge_at: datetime | None
    grants: list[dict[str, Any]] = Field(description="Newest first: source, days, starts/ends")


def _plan_settings_out(payments: PaymentsServices) -> PlanSettingsOut:
    v = payments.manage_plan().view()
    return PlanSettingsOut(
        **v.settings.__dict__,
        options=[
            PlanOptionOut(**o.__dict__, gst_paise=gst_inside(o.price_paise, v.settings.gst_bps))
            for o in v.options
        ],
        stats=v.stats,
    )


def _user_plan_out(user_id: uuid.UUID, status: Any, grants: list[dict[str, Any]]) -> UserPlanOut:
    return UserPlanOut(
        user_id=user_id,
        active=status.active,
        access_until=status.access_until,
        days_left=status.days_left,
        in_free_period=status.in_free_period,
        autopay_status=status.autopay_status,
        autopay_next_charge_at=status.autopay_next_charge_at,
        grants=grants,
    )


@admin_router.get("/plan", response_model=PlanSettingsOut)
def get_plan_settings(payments: Payments) -> PlanSettingsOut:
    """The worker plan's settings and live numbers (any staff member)."""
    return _plan_settings_out(payments)


@admin_router.patch("/plan", response_model=PlanSettingsOut)
def change_plan_settings(
    body: PlanSettingsBody, staff: CurrentStaff, payments: Payments, request: Request
) -> PlanSettingsOut:
    """Admin only, audited with before/after. Applies to new orders and new free days; a
    running auto-pay keeps the amount it was set up with. ``per_unlock`` switches back to a
    fee per contact (unlock prices from ``/admin/v1/prices``)."""
    s = _admin(staff)
    changes = body.model_dump(exclude_none=True, exclude={"reason"})
    prices = {
        code: changes.pop(f"{code}_paise")
        for code in ("month", "half_year", "year")
        if f"{code}_paise" in changes
    }
    if "gstin" in changes:
        changes["gstin"] = changes["gstin"].strip().upper() or None
    payments.manage_plan().change(s.user_id, changes, prices, body.reason, s.ip)
    forget_public_meta(request)
    return _plan_settings_out(payments)


@admin_router.get("/users/{user_id}/plan", response_model=UserPlanOut)
def get_user_plan(user_id: uuid.UUID, payments: Payments) -> UserPlanOut:
    """User detail page: access left, auto-pay, and why each day was given."""
    status, grants = payments.manage_plan().user(user_id)
    return _user_plan_out(user_id, status, grants)


@admin_router.post("/users/{user_id}/plan/grant", response_model=UserPlanOut)
def grant_plan_days(
    user_id: uuid.UUID, body: PlanGrantBody, staff: CurrentStaff, payments: Payments
) -> UserPlanOut:
    """Admin only, audited: give free days (support, a payment problem)."""
    s = _admin(staff)
    status, grants = payments.manage_plan().grant(s.user_id, user_id, body.days, body.reason, s.ip)
    return _user_plan_out(user_id, status, grants)
