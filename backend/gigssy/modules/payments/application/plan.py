"""Worker plan: one of three plans to apply to gigs (owner, 12 and 24 Dec 2026).

What a worker sees
* Browsing gigs is always free. Applying needs an active plan; free days count.
* Once a client accepts them the contact opens free, even if the plan ended since.
* Every account gets ``welcome_days`` (30) free from sign-up; accounts that existed at launch
  got 30 days from launch day (migration 0016).
* A referral that counts gives BOTH people ``referral_days`` (30) more (referrals.py).
* Plans (``payments.plan_options``): 1 month ₹59, 6 months ₹299, 1 year ₹529, GST included.
  Paying early is fine: the new days come after the days left. Nothing renews by itself.
* Auto-pay (``AUTOPAY_ENABLED``, off) renews the 1-month plan; its first charge is booked for
  the moment access runs out, so no money is asked for during a free month.

Rules that keep the money right
* ``plan_access.access_until`` is the single answer to "may this person apply now?". Every
  grant extends it from max(now, access_until) under a row lock, so days stack and two grants
  at the same moment can't both start from the old end.
* Each grant is also a ``plan_grants`` row with a unique key (one welcome, one per referral
  friend, one per paid order), so a redelivered event or webhook grants nothing twice.
* A plan payment refunded in FULL takes its unused days back when the money has gone back
  (``take_back_plan_days``); a part refund is goodwill and leaves them.
* Money is only ever counted from a SIGNED webhook (or reconciliation), never from the app.
* Prices include GST: the order stores the GST inside its amount and the ledger books that.
* One unpaid plan order per person. Choosing another plan closes the old order; if the old one
  is paid after all, it still gives its own days (webhook, or reconciliation for 24 hours).
* The admin changes prices, GST and free days. Changes apply to NEW orders.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.checkout import session_for
from gigssy.modules.payments.domain.models import (
    AutopayGateway,
    GatewayFactory,
    GatewayOrder,
    LedgerLine,
    SubscriptionEvent,
    build_sale_ledger,
)
from gigssy.shared.audit import AuditEntry
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Money,
    NotFound,
    new_id,
)
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

REMIND_BEFORE = timedelta(days=3)  # "your plan ends soon" goes out this far ahead
AUTOPAY_MIN_LEAD = timedelta(minutes=30)  # a first auto-pay charge is never booked sooner
MAX_ADMIN_GRANT_DAYS = 90
# Bounds (the DB CHECKs say the same)
PRICE_RANGE = (100, 1_000_000)  # ₹1 .. ₹10,000
GST_BPS_RANGE = (0, 2_800)  # 0% .. 28%
FREE_DAYS_RANGE = (0, 366)
GSTIN = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
AUTOPAY_PLAN = "month"  # the plan auto-pay renews


# ---------------------------------------------------------------- errors
class UnknownPlan(DomainError):
    code = "UNKNOWN_PLAN"
    http_status = 422


class PlanChanged(Conflict):
    """Two different plans were chosen at the same moment; only one order can wait."""

    code = "PLAN_CHANGED"


class AutopayActive(Conflict):
    code = "AUTOPAY_ACTIVE"


class AutopayNotSetUp(Conflict):
    code = "AUTOPAY_NOT_SET_UP"


class AutopayUnavailable(DomainError):
    code = "AUTOPAY_UNAVAILABLE"
    http_status = 503


class InvalidPlanSettings(DomainError):
    code = "INVALID_PLAN_SETTINGS"
    http_status = 422


# ---------------------------------------------------------------- pure rules
def gst_inside(price_paise: int, gst_bps: int) -> int:
    """The GST contained in a GST-included price, to the nearest paisa.
    ₹59 at 18% (1800 bps) -> 900 paise (₹9.00)."""
    whole = 10_000 + gst_bps
    return (price_paise * gst_bps + whole // 2) // whole


@dataclass(frozen=True)
class PlanOption:
    code: str  # month | half_year | year
    period_days: int
    price_paise: int  # what the worker pays, GST included


@dataclass(frozen=True)
class PlanSettings:
    gst_bps: int
    welcome_days: int
    referral_days: int
    gstin: str | None = None  # printed on receipts
    updated_at: datetime | None = None

    def validate(self) -> None:
        def within(value: int, bounds: tuple[int, int], label: str) -> None:
            if not bounds[0] <= value <= bounds[1]:
                raise InvalidPlanSettings(f"{label} must be between {bounds[0]} and {bounds[1]}")

        within(self.gst_bps, GST_BPS_RANGE, "gst_bps")
        within(self.welcome_days, FREE_DAYS_RANGE, "welcome_days")
        within(self.referral_days, FREE_DAYS_RANGE, "referral_days")
        if self.gstin is not None and not GSTIN.match(self.gstin):
            raise InvalidPlanSettings("that is not a GST number (15 characters)")


SETTING_FIELDS = (
    "gst_bps",
    "welcome_days",
    "referral_days",
    "gstin",
)


@dataclass(frozen=True)
class AccessRow:
    user_id: uuid.UUID
    access_until: datetime
    autopay_status: str = "none"  # none | pending | active | halted | cancelled
    autopay_gateway: str | None = None
    autopay_subscription_id: str | None = None
    autopay_url: str | None = None
    autopay_amount_paise: int | None = None
    autopay_tax_paise: int | None = None
    autopay_period_days: int | None = None


@dataclass(frozen=True)
class GrantRow:
    """The days one paid order gave, not refunded yet."""

    id: uuid.UUID
    user_id: uuid.UUID
    starts_at: datetime
    ends_at: datetime


def days_left(access_until: datetime, now: datetime) -> int:
    """Whole days left, rounded up (23 hours left = 1 day): what a person expects to read."""
    if access_until <= now:
        return 0
    seconds = (access_until - now).total_seconds()
    return int(-(-seconds // 86_400))


# ---------------------------------------------------------------- ports
JoinedAtLookup = Callable[[uuid.UUID], "datetime | None"]


class PlanStore(Protocol):
    def settings(self) -> PlanSettings: ...
    def settings_for_update(self) -> PlanSettings: ...
    def save_settings(self, s: PlanSettings, staff_id: uuid.UUID, at: datetime) -> None: ...
    def options(self) -> list[PlanOption]: ...
    def set_price(self, code: str, price_paise: int) -> None: ...
    def access_for_update(self, user_id: uuid.UUID) -> AccessRow | None: ...
    def create_access(self, user_id: uuid.UUID, access_until: datetime) -> bool: ...
    def set_access_until(self, user_id: uuid.UUID, until: datetime, at: datetime) -> None: ...
    def add_grant(
        self,
        grant_id: uuid.UUID,
        user_id: uuid.UUID,
        source: str,
        days: int,
        starts_at: datetime,
        ends_at: datetime,
        order_id: uuid.UUID | None = None,
        referee_id: uuid.UUID | None = None,
        staff_id: uuid.UUID | None = None,
        note: str | None = None,
    ) -> bool: ...
    def grant_for_order(self, order_id: uuid.UUID) -> GrantRow | None: ...
    def refund_grant(self, grant: GrantRow, unused: timedelta, at: datetime) -> None: ...
    def paid_cover(self, user_id: uuid.UUID, at: datetime) -> bool: ...
    def referral_days_earned(self, user_id: uuid.UUID) -> int: ...
    def referral_rewards_since(self, user_id: uuid.UUID, since: datetime) -> int: ...
    def grants(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]: ...
    def set_autopay(self, user_id: uuid.UUID, at: datetime, **cols: Any) -> None: ...
    def start_autopay(
        self,
        user_id: uuid.UUID,
        gateway: str,
        subscription_id: str,
        url: str | None,
        amount_paise: int,
        tax_paise: int,
        period_days: int,
        at: datetime,
    ) -> bool: ...
    def access_by_subscription(self, gateway: str, subscription_id: str) -> AccessRow | None: ...
    def live_plan_order(self, user_id: uuid.UUID) -> Any: ...
    def insert_plan_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        amount_paise: int,
        tax_paise: int,
        period_days: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
        paid_at: datetime | None = None,
    ) -> bool: ...
    def insert_plan_unlock_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        idempotency_key: str,
        at: datetime,
    ) -> bool: ...
    def due_reminders(self, now: datetime, until: datetime, limit: int) -> list[AccessRow]: ...
    def mark_reminded(self, user_id: uuid.UUID, access_until: datetime) -> None: ...
    def stats(self, now: datetime) -> dict[str, int]: ...


class PlanUnitOfWork(Protocol):
    @property
    def plan(self) -> PlanStore: ...
    @property
    def payments(self) -> Any: ...
    @property
    def refunds(self) -> Any: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def audit(self) -> Any: ...
    def __enter__(self) -> PlanUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], PlanUnitOfWork]


class HasPlanStore(Protocol):
    """Any unit of work that carries the plan store (payments, referrals)."""

    @property
    def plan(self) -> PlanStore: ...


# ---------------------------------------------------------------- the access book (shared)
@dataclass
class AccessBook:
    """Makes the welcome row on first need and extends access. Callers own the transaction."""

    joined_at: JoinedAtLookup

    def ensure(
        self, uow: HasPlanStore, settings: PlanSettings, user_id: uuid.UUID, now: datetime
    ) -> AccessRow:
        row = uow.plan.access_for_update(user_id)
        if row is not None:
            return row
        start = self.joined_at(user_id) or now
        end = start + timedelta(days=settings.welcome_days)
        if uow.plan.create_access(user_id, end) and settings.welcome_days > 0:
            uow.plan.add_grant(new_id(), user_id, "welcome", settings.welcome_days, start, end)
        row = uow.plan.access_for_update(user_id)
        if row is None:  # can't happen: the row was just made (by us or a parallel request)
            raise Conflict("could not open plan access, try again")
        return row

    def extend(
        self,
        uow: HasPlanStore,
        settings: PlanSettings,
        user_id: uuid.UUID,
        days: int,
        source: str,
        now: datetime,
        **ref: Any,
    ) -> bool:
        """Add ``days`` after whatever access is left. False = this grant was already given."""
        if days <= 0:
            return False
        row = self.ensure(uow, settings, user_id, now)
        start = max(row.access_until, now)
        end = start + timedelta(days=days)
        if not uow.plan.add_grant(new_id(), user_id, source, days, start, end, **ref):
            return False
        uow.plan.set_access_until(user_id, end, now)
        return True


# ---------------------------------------------------------------- status
@dataclass(frozen=True)
class PlanStatus:
    active: bool
    access_until: datetime
    days_left: int
    in_free_period: bool  # only free days left: no paid month running or booked
    options: list[PlanOption]
    gst_bps: int
    welcome_days: int
    referral_days: int
    can_pay_now: bool
    autopay_status: str
    autopay_url: str | None
    autopay_amount_paise: int | None
    autopay_next_charge_at: datetime | None
    pending_order_id: uuid.UUID | None


def _status(
    uow: PlanUnitOfWork, settings: PlanSettings, row: AccessRow, now: datetime
) -> PlanStatus:
    active = row.access_until > now
    live = uow.plan.live_plan_order(row.user_id)
    autopay_on = row.autopay_status == "active"
    return PlanStatus(
        active=active,
        access_until=row.access_until,
        days_left=days_left(row.access_until, now),
        in_free_period=active and not uow.plan.paid_cover(row.user_id, now),
        options=uow.plan.options(),
        gst_bps=settings.gst_bps,
        welcome_days=settings.welcome_days,
        referral_days=settings.referral_days,
        can_pay_now=not autopay_on,
        autopay_status=row.autopay_status,
        autopay_url=row.autopay_url if row.autopay_status == "pending" else None,
        autopay_amount_paise=row.autopay_amount_paise if autopay_on else None,
        autopay_next_charge_at=max(row.access_until, now) if autopay_on else None,
        pending_order_id=live.id if live is not None else None,
    )


@dataclass
class GetPlan:
    uow_factory: UowFactory
    book: AccessBook
    clock: Clock

    def __call__(self, user_id: uuid.UUID) -> PlanStatus:
        now = self.clock.now()
        with self.uow_factory() as uow:
            settings = uow.plan.settings()
            row = self.book.ensure(uow, settings, user_id, now)
            out = _status(uow, settings, row, now)
            uow.commit()  # keeps a newly made welcome row
            return out


def has_access(uow: HasPlanStore, book: AccessBook, user_id: uuid.UUID, now: datetime) -> bool:
    settings = uow.plan.settings()
    return book.ensure(uow, settings, user_id, now).access_until > now


# ---------------------------------------------------------------- one-off payment
@dataclass(frozen=True)
class PlanOrderResult:
    order_id: uuid.UUID
    gateway: str
    gateway_order_id: str
    amount_paise: int
    tax_paise: int
    currency: str
    period_days: int
    status: str  # created | paid | failed | expired | refunded
    access_until: datetime | None  # filled in once paid
    payment_session_id: str | None = None


def _order_result(o: Any, access_until: datetime | None) -> PlanOrderResult:
    tax = int(o.tax_paise or 0)
    return PlanOrderResult(
        order_id=o.id,
        gateway=o.gateway,
        gateway_order_id=o.gateway_order_id or "",
        amount_paise=o.amount_paise,
        tax_paise=tax,
        currency="INR",
        period_days=int(o.period_days or 0),
        status=o.status,
        access_until=access_until if o.status == "paid" else None,
    )


def _option(uow: PlanUnitOfWork, code: str) -> PlanOption:
    option = next((o for o in uow.plan.options() if o.code == code), None)
    if option is None:
        raise UnknownPlan("choose one of the plans on offer")
    return option


def _is_for(order: Any, option: PlanOption) -> bool:
    return (order.period_days, order.amount_paise) == (option.period_days, option.price_paise)


@dataclass
class BuyPlan:
    uow_factory: UowFactory
    book: AccessBook
    gateways: GatewayFactory
    clock: Clock

    def __call__(self, user_id: uuid.UUID, plan_code: str, idempotency_key: str) -> PlanOrderResult:
        now = self.clock.now()
        with self.uow_factory() as uow:
            settings = uow.plan.settings()
            option = _option(uow, plan_code)
            existing = uow.payments.order_by_key(user_id, idempotency_key)  # a double tap / retry
            if existing is not None and (
                existing.kind != "subscription" or existing.period_days != option.period_days
            ):
                raise Conflict("this Idempotency-Key was already used for something else")
            resumed = _order_result(existing, None) if existing is not None else None
            if resumed is None:
                row = self.book.ensure(uow, settings, user_id, now)
                if row.autopay_status == "active":
                    raise AutopayActive("auto-pay already renews your plan")
                live = uow.plan.live_plan_order(user_id)
                if live is not None and _is_for(live, option):
                    resumed = _order_result(live, None)  # the same plan again: same checkout
                elif live is not None:
                    uow.payments.expire(live.id)  # another plan, or a new price
                uow.commit()
        if resumed is not None:
            return self._ready(resumed)

        amount = Money(option.price_paise)
        gateway = self.gateways.get()
        order_id = new_id()
        # Network call OUTSIDE any DB transaction: never hold locks while a vendor is slow.
        gw_order = gateway.create_order(amount, receipt=str(order_id), payer=user_id)
        with self.uow_factory() as uow:
            # A parallel tap that won inserts first; ours is then dropped by orders_one_live_plan
            # and the extra gateway order simply expires unpaid.
            uow.plan.insert_plan_order(
                order_id,
                user_id,
                amount.paise,
                gst_inside(option.price_paise, settings.gst_bps),
                option.period_days,
                gw_order.gateway,
                gw_order.gateway_order_id,
                idempotency_key,
            )
            uow.commit()
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id) or uow.plan.live_plan_order(user_id)
            if order is None:
                raise Conflict("could not create the plan order, try again")
            if not _is_for(order, option):  # never hand back a checkout for another plan
                raise PlanChanged("another plan was chosen at the same time, try again")
            result = _order_result(order, None)
        # When a parallel tap won, its own session is looked up, not ours.
        return self._ready(result, gw_order if result.order_id == order_id else None)

    def _ready(self, r: PlanOrderResult, fresh: GatewayOrder | None = None) -> PlanOrderResult:
        session = session_for(self.gateways, r.gateway, r.gateway_order_id, r.status, fresh)
        return replace(r, payment_session_id=session)


@dataclass
class GetPlanOrder:
    uow_factory: UowFactory

    def __call__(self, user_id: uuid.UUID, order_id: uuid.UUID) -> PlanOrderResult:
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id)
            if order is None or order.user_id != user_id or order.kind != "subscription":
                raise NotFound("plan order")  # same answer for "not yours": no probing
            row = uow.plan.access_for_update(user_id)
            return _order_result(order, row.access_until if row else None)


def grant_plan_order(
    uow: PlanUnitOfWork,
    book: AccessBook,
    order: Any,
    payment_id: uuid.UUID,
    now: datetime,
    surplus: Callable[[str], str],
) -> str:
    """A captured one-off plan payment (from ``_grant``, which already recorded the payment).
    Caller owns the transaction. A second payment for an order already paid goes back."""
    lines = build_sale_ledger(
        new_id(), order.id, order.amount_paise, "revenue_subscription", order.tax_paise
    )
    uow.payments.add_ledger(lines)  # also for an extra payment: its refund is booked against it
    if order.status in {"paid", "partially_refunded", "refunded"}:
        return surplus("duplicate_paid")  # its days were given once; they never come twice
    uow.payments.mark_paid(order.id, now)
    settings = uow.plan.settings()
    book.extend(
        uow, settings, order.user_id, int(order.period_days), "purchase", now, order_id=order.id
    )
    _tell_plan_paid(uow, book.ensure(uow, settings, order.user_id, now), autopay=False)
    logger.info("plan_purchased", extra={"order_id": str(order.id), "payment_id": str(payment_id)})
    return "plan_paid"


def _tell_plan_paid(uow: Any, row: AccessRow, *, autopay: bool) -> None:
    uow.outbox.add(
        [
            DomainEvent(
                "PlanPaid",
                row.user_id,
                {
                    "user_id": str(row.user_id),
                    "access_until": row.access_until.isoformat(),
                    "autopay": str(autopay).lower(),
                },
            )
        ]
    )


def take_back_plan_days(
    uow: HasPlanStore, user_id: uuid.UUID, order_id: uuid.UUID, now: datetime
) -> datetime | None:
    """The order's money went back in full: its unused days go too. Days already used stay used,
    and days given after it (another plan, a referral) move forward, so none of those are lost.
    Returns the new end of access; None = there was nothing to take. Caller owns the
    transaction."""
    row = uow.plan.access_for_update(user_id)  # first the lock, then read the days
    grant = uow.plan.grant_for_order(order_id)
    if row is None or grant is None:
        return None
    unused = max(grant.ends_at - max(grant.starts_at, now), timedelta(0))
    uow.plan.refund_grant(grant, unused, now)
    if not unused or row.access_until <= now:
        return None
    until = max(row.access_until - unused, now)
    uow.plan.set_access_until(user_id, until, now)
    return until


# ---------------------------------------------------------------- auto-pay
@dataclass
class SetupAutopay:
    uow_factory: UowFactory
    book: AccessBook
    gateways: GatewayFactory
    clock: Clock
    enabled: bool = True  # AUTOPAY_ENABLED

    def __call__(self, user_id: uuid.UUID) -> PlanStatus:
        if not self.enabled:
            raise AutopayUnavailable("auto-pay is switched off")
        now = self.clock.now()
        with self.uow_factory() as uow:
            settings = uow.plan.settings()
            option = _option(uow, AUTOPAY_PLAN)
            row = self.book.ensure(uow, settings, user_id, now)
            uow.commit()
        if row.autopay_status == "active":
            raise AutopayActive("auto-pay is already on")
        if row.autopay_status == "pending":
            return GetPlan(self.uow_factory, self.book, self.clock)(user_id)  # same link again

        gateway = self.gateways.get()
        if not isinstance(gateway, AutopayGateway):
            raise AutopayUnavailable(f"auto-pay is not available with {gateway.name}")
        # The first charge is when access runs out: free days and paid days are never charged.
        start_at = max(row.access_until, now + AUTOPAY_MIN_LEAD)
        amount = Money(option.price_paise)
        sub = gateway.create_subscription(amount, option.period_days, start_at, str(user_id))
        with self.uow_factory() as uow:
            started = uow.plan.start_autopay(
                user_id,
                gateway.name,
                sub.subscription_id,
                sub.auth_url,
                amount.paise,
                gst_inside(option.price_paise, settings.gst_bps),
                option.period_days,
                now,
            )
            uow.commit()
        if not started:  # a parallel tap set one up first: drop ours at the gateway
            try:
                gateway.cancel_subscription(sub.subscription_id)
            except Exception:  # best effort; it was never authorised, so it can't charge
                logger.warning(
                    "autopay_duplicate_not_cancelled", extra={"sub": sub.subscription_id}
                )
        return GetPlan(self.uow_factory, self.book, self.clock)(user_id)


@dataclass
class CancelAutopay:
    uow_factory: UowFactory
    book: AccessBook
    gateways: GatewayFactory
    clock: Clock

    def __call__(self, user_id: uuid.UUID) -> PlanStatus:
        now = self.clock.now()
        with self.uow_factory() as uow:
            row = self.book.ensure(uow, uow.plan.settings(), user_id, now)
            uow.commit()
        if row.autopay_status not in {"active", "pending", "halted"}:
            raise AutopayNotSetUp("auto-pay is not on")
        assert row.autopay_gateway is not None and row.autopay_subscription_id is not None
        gateway = self.gateways.get(row.autopay_gateway)
        if not isinstance(gateway, AutopayGateway):
            raise AutopayUnavailable(f"auto-pay is not available with {gateway.name}")
        gateway.cancel_subscription(row.autopay_subscription_id)  # outside the transaction
        with self.uow_factory() as uow:
            uow.plan.set_autopay(user_id, now, autopay_status="cancelled", autopay_url=None)
            uow.commit()
        # Days already paid for stay: access runs to access_until.
        return GetPlan(self.uow_factory, self.book, self.clock)(user_id)


def apply_subscription_event(
    uow: PlanUnitOfWork,
    book: AccessBook,
    ev: SubscriptionEvent,
    now: datetime,
    schedule_refund: Callable[[uuid.UUID], object],
) -> str:
    """A signed auto-pay webhook. Caller owns the transaction (and already deduped the event)."""
    row = uow.plan.access_by_subscription(ev.gateway, ev.subscription_id)
    if row is None:
        return "unknown_subscription"
    if ev.kind == "active":
        if row.autopay_status in {"pending", "halted"}:
            uow.plan.set_autopay(row.user_id, now, autopay_status="active", autopay_url=None)
        return "autopay_active"
    if ev.kind == "halted":
        if row.autopay_status != "cancelled":
            uow.plan.set_autopay(row.user_id, now, autopay_status="halted")
        return "autopay_halted"
    if ev.kind == "cancelled":
        uow.plan.set_autopay(row.user_id, now, autopay_status="cancelled", autopay_url=None)
        return "autopay_cancelled"
    if ev.kind != "charged" or ev.payment is None:
        return "ignored"
    return _autopay_charged(uow, book, row, ev, now, schedule_refund)


def _autopay_charged(
    uow: PlanUnitOfWork,
    book: AccessBook,
    row: AccessRow,
    ev: SubscriptionEvent,
    now: datetime,
    schedule_refund: Callable[[uuid.UUID], object],
) -> str:
    p = ev.payment
    assert p is not None
    expected = int(row.autopay_amount_paise or 0)
    tax = int(row.autopay_tax_paise or 0)
    period = int(row.autopay_period_days or _option(uow, AUTOPAY_PLAN).period_days)
    order_id = new_id()
    # Every month is an order of its own (so payments, ledger, refunds and the admin views work
    # as for any sale). The gateway's payment id keys it: a redelivery inserts nothing.
    if not uow.plan.insert_plan_order(
        order_id,
        row.user_id,
        p.amount.paise,
        tax if p.amount.paise == expected else 0,
        period,
        ev.gateway,
        p.gateway_order_id or f"autopay:{p.gateway_payment_id}",
        f"autopay:{p.gateway_payment_id}",
        paid_at=now,
    ):
        return "duplicate"
    payment_id = new_id()
    if not uow.payments.insert_payment(
        payment_id, order_id, p.gateway_payment_id, p.amount.paise, now
    ):
        return "duplicate"
    if p.amount.paise != expected:
        # Never grant on a different amount: book it (GST-inclusive fallback), close the order
        # and send the money back in full.
        uow.payments.add_ledger(
            build_sale_ledger(new_id(), order_id, p.amount.paise, "revenue_subscription")
        )
        uow.payments.mark_failed(order_id)
        schedule_refund(payment_id)
        logger.error("autopay_amount_mismatch", extra={"order_id": str(order_id)})
        return "amount_mismatch"
    lines: list[LedgerLine] = build_sale_ledger(
        new_id(), order_id, p.amount.paise, "revenue_subscription", tax
    )
    uow.payments.add_ledger(lines)
    if row.autopay_status != "active":
        uow.plan.set_autopay(row.user_id, now, autopay_status="active", autopay_url=None)
    book.extend(uow, uow.plan.settings(), row.user_id, period, "autopay", now, order_id=order_id)
    _tell_plan_paid(uow, book.ensure(uow, uow.plan.settings(), row.user_id, now), autopay=True)
    return "plan_paid"


# ---------------------------------------------------------------- unlock covered by the plan
def open_contact(
    uow: PlanUnitOfWork,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    job_id: uuid.UUID,
    idempotency_key: str,
    now: datetime,
) -> uuid.UUID:
    """A ₹0 'plan' order + the unlock row + ContactUnlocked, in the caller's transaction.
    The plan was needed to apply; an accepted worker pays nothing more, also when it has ended
    since. Returns the order id."""
    order_id = new_id()
    if not uow.plan.insert_plan_unlock_order(
        order_id, user_id, application_id, idempotency_key, now
    ):
        raise Conflict("could not unlock right now, try again")
    if uow.payments.insert_unlock(new_id(), application_id, order_id, user_id, job_id):
        uow.outbox.add(
            [
                DomainEvent(
                    "ContactUnlocked",
                    application_id,
                    {
                        "application_id": str(application_id),
                        "job_id": str(job_id),
                        "freelancer_id": str(user_id),
                        "order_id": str(order_id),
                    },
                )
            ]
        )
    return order_id


# ---------------------------------------------------------------- reminders (worker)
@dataclass
class PlanReminders:
    """Hourly: one "your plan ends soon" per access end, for people without auto-pay."""

    uow_factory: UowFactory
    clock: Clock
    batch: int = 200

    def __call__(self) -> int:
        now = self.clock.now()
        with self.uow_factory() as uow:
            cheapest = min(o.price_paise for o in uow.plan.options())
            due = uow.plan.due_reminders(now, now + REMIND_BEFORE, self.batch)
            for row in due:
                uow.outbox.add(
                    [
                        DomainEvent(
                            "PlanEndingSoon",
                            row.user_id,
                            {
                                "user_id": str(row.user_id),
                                "access_until": row.access_until.isoformat(),
                                "from_paise": cheapest,
                            },
                        )
                    ]
                )
                uow.plan.mark_reminded(row.user_id, row.access_until)
            uow.commit()
        return len(due)


# ---------------------------------------------------------------- admin
@dataclass(frozen=True)
class PlanAdminView:
    settings: PlanSettings
    options: list[PlanOption]
    stats: dict[str, int]


@dataclass
class ManagePlan:
    uow_factory: UowFactory
    book: AccessBook
    clock: Clock

    def view(self) -> PlanAdminView:
        with self.uow_factory() as uow:
            s = uow.plan.settings()
            return PlanAdminView(s, uow.plan.options(), uow.plan.stats(self.clock.now()))

    def change(
        self,
        staff_id: uuid.UUID,
        changes: dict[str, Any],
        prices: dict[str, int],
        reason: str,
        ip: str | None = None,
    ) -> PlanAdminView:
        """``prices``: plan code -> GST-included price, only the ones to change."""
        unknown = set(changes) - set(SETTING_FIELDS)
        if unknown:
            raise InvalidPlanSettings(f"unknown settings: {', '.join(sorted(unknown))}")
        for code, paise in prices.items():
            if not PRICE_RANGE[0] <= paise <= PRICE_RANGE[1]:
                raise InvalidPlanSettings(
                    f"the {code} price must be between {PRICE_RANGE[0]} and {PRICE_RANGE[1]} paise"
                )
        now = self.clock.now()
        with self.uow_factory() as uow:
            current = uow.plan.settings_for_update()  # also serialises price changes
            wanted = replace(current, **changes)
            wanted.validate()
            diff = {
                f: (getattr(current, f), getattr(wanted, f))
                for f in SETTING_FIELDS
                if getattr(current, f) != getattr(wanted, f)
            }
            old_prices = {o.code: o.price_paise for o in uow.plan.options()}
            if set(prices) - set(old_prices):
                raise UnknownPlan("no such plan")
            for code, paise in prices.items():
                if old_prices[code] != paise:
                    uow.plan.set_price(code, paise)
                    diff[f"{code}_paise"] = (old_prices[code], paise)
            if not diff:
                raise InvalidPlanSettings("nothing to change")
            uow.plan.save_settings(wanted, staff_id, now)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "plan.settings_change",
                    "plan_settings",
                    None,
                    {
                        "before": {f: old for f, (old, _new) in diff.items()},
                        "after": {f: new for f, (_old, new) in diff.items()},
                        "reason": reason,
                    },
                    ip,
                )
            )
            uow.commit()
        return self.view()

    def user(self, user_id: uuid.UUID) -> tuple[PlanStatus, list[dict[str, Any]]]:
        now = self.clock.now()
        with self.uow_factory() as uow:
            settings = uow.plan.settings()
            row = self.book.ensure(uow, settings, user_id, now)
            out = (_status(uow, settings, row, now), uow.plan.grants(user_id, 50))
            uow.commit()
            return out

    def grant(
        self,
        staff_id: uuid.UUID,
        user_id: uuid.UUID,
        days: int,
        reason: str,
        ip: str | None = None,
    ) -> tuple[PlanStatus, list[dict[str, Any]]]:
        """Support: give someone free days (a goodwill gesture, a payment problem)."""
        if not 1 <= days <= MAX_ADMIN_GRANT_DAYS:
            raise InvalidPlanSettings(f"days must be between 1 and {MAX_ADMIN_GRANT_DAYS}")
        now = self.clock.now()
        with self.uow_factory() as uow:
            settings = uow.plan.settings()
            self.book.extend(
                uow, settings, user_id, days, "admin", now, staff_id=staff_id, note=reason
            )
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "plan.grant_days",
                    "user",
                    user_id,
                    {"days": days, "reason": reason},
                    ip,
                )
            )
            uow.commit()
        return self.user(user_id)
