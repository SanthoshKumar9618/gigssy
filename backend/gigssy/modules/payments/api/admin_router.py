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

from gigssy.modules.payments.application.refunds import RefundView
from gigssy.modules.payments.infra.wiring import PaymentsServices
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: payments"], dependencies=[Depends(current_staff)]
)


def get_payments(request: Request) -> PaymentsServices:
    services: PaymentsServices = request.app.state.payments
    return services


Payments = Annotated[PaymentsServices, Depends(get_payments)]
Limit = Annotated[int, Query(ge=1, le=200)]


def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can move money")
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
) -> list[dict[str, Any]]:
    return payments.admin_read.orders(status, user_id, limit)


@admin_router.get("/unlocks")
def list_unlocks(user_id: uuid.UUID, payments: Payments, limit: Limit = 50) -> list[dict[str, Any]]:
    """User detail page: what this freelancer paid to unlock."""
    return payments.admin_read.unlocks_of(user_id, limit)


@admin_router.get("/refunds")
def list_refunds(
    payments: Payments,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    limit: Limit = 50,
) -> list[dict[str, Any]]:
    """``?status=requested`` = waiting for a second admin; ``?status=failed`` = admin queue."""
    return payments.admin_read.refunds(status, limit)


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
    kind: str = Field(..., pattern=r"^(unlock|boost_urgent|boost_wide)$")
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
    kind: str = Field(..., pattern=r"^(unlock|boost_urgent|boost_wide)$")
    category_code: str = Field(..., pattern=r"^[a-z_]{2,32}$")
    reason: str = Field(..., min_length=5, max_length=300)


class PriceEntryOut(BaseModel):
    amount_paise: int
    valid_from: datetime
    valid_to: datetime | None = Field(description="Set when a scheduled change ends this price")


class PriceItemOut(BaseModel):
    kind: str = Field(description="unlock | boost_urgent | boost_wide")
    category: str
    current: PriceEntryOut | None = Field(description="In force now; None = not priced yet")
    scheduled: PriceEntryOut | None = Field(description="The next change, not started yet")


@admin_router.get("/prices", response_model=list[PriceItemOut])
def list_prices(payments: Payments) -> list[dict[str, Any]]:
    """Per kind and category: the price in force now and the next scheduled change."""
    return payments.manage_prices().list()


@admin_router.post("/prices", status_code=201, response_model=PriceChangeOut)
def change_price(body: PriceChangeBody, staff: CurrentStaff, payments: Payments) -> PriceChangeOut:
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
    return PriceChangeOut(
        kind=r.kind, categories=r.categories, amount_paise=r.amount_paise, starts_at=r.starts_at
    )


@admin_router.post("/prices/cancel-scheduled", status_code=204)
def cancel_scheduled_price(body: PriceCancelBody, staff: CurrentStaff, payments: Payments) -> None:
    """Admin only. Drop a change that has not started; the current price runs on."""
    s = _admin(staff)
    payments.manage_prices().cancel_scheduled(
        s.user_id, body.kind, body.category_code, body.reason, s.ip
    )


@admin_router.get("/webhooks")
def list_webhooks(
    payments: Payments, only_problems: bool = False, limit: Limit = 50
) -> list[dict[str, Any]]:
    """Webhook log: bad signatures, unknown orders, amount mismatches show up here."""
    return payments.admin_read.webhooks(only_problems, limit)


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
