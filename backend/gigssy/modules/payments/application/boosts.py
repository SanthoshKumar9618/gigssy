"""B5: paid boosts (BR-18). The URGENT tag is never free: a client buys it, like an unlock.

Same money path as unlocks (doc 8): price book -> gateway order -> ONLY a signed webhook (or
reconciliation asking the gateway) grants it -> balanced ledger -> ``JobBoosted`` in the same
transaction. Jobs then sets the URGENT stamp / boost window on the job, and Notifications
re-alerts freelancers (urgent: "URGENT" alert; wide: a wider radius).

Tiers (doc 4 ``boost_tier``):
* ``urgent``: the job must start within 24 h (BR-18). Lasts until the job starts.
* ``wide``: alert freelancers further away. Lasts 24 h (or until the job ends).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.checkout import session_for
from gigssy.modules.payments.domain.models import (
    GatewayFactory,
    GatewayOrder,
    LedgerLine,
    build_sale_ledger,
    is_ledger_balanced,
)
from gigssy.shared.kernel import Clock, Conflict, DomainError, DomainEvent, NotFound, new_id

URGENT_WINDOW = timedelta(hours=24)  # BR-18: URGENT only for a start within 24 hours
WIDE_DURATION = timedelta(hours=24)
MIN_RUNWAY = timedelta(minutes=30)  # don't sell a boost that would run for 2 minutes
BOOST_TIERS = ("urgent", "wide")


class BoostNotAllowed(Conflict):
    code = "BOOST_NOT_ALLOWED"


class AlreadyBoosted(Conflict):
    code = "ALREADY_BOOSTED"


# ---------------------------------------------------------------- port (Jobs supplies it)
@dataclass(frozen=True)
class JobFacts:
    job_id: uuid.UUID
    client_id: uuid.UUID
    status: str
    category: str
    starts_at: datetime
    ends_at: datetime
    public_from: datetime | None = None  # 6.8: before this only invited people can find it
    hidden: bool = False  # by staff (A6)


JobFactsLookup = Callable[[uuid.UUID], "JobFacts | None"]


def boost_window(tier: str, job: JobFacts, now: datetime) -> tuple[datetime, datetime] | None:
    """When a boost bought ``now`` would run, or None if this job can't have it (pure rule)."""
    if job.status != "open" or job.ends_at <= now:
        return None
    if job.hidden:
        return None
    if job.public_from is not None and now < job.public_from:
        return None  # nobody else can find it: the money would buy nothing yet
    if tier == "urgent":
        if job.starts_at - now > URGENT_WINDOW:
            return None  # BR-18
        # An unfilled job expires at its start (BR-17), so URGENT runs until then.
        end = min(job.starts_at, job.ends_at) if job.starts_at > now else job.ends_at
    elif tier == "wide":
        end = min(now + WIDE_DURATION, job.ends_at)
    else:
        return None
    return (now, end) if end > now else None


# ---------------------------------------------------------------- store ports
class BoostStore(Protocol):
    def order_by_key(self, user_id: uuid.UUID, key: str) -> Any: ...
    def order(self, order_id: uuid.UUID) -> Any: ...
    def live_boost_order(self, job_id: uuid.UUID, tier: str) -> Any: ...
    def active_boost(self, job_id: uuid.UUID, tier: str, at: datetime) -> bool: ...
    def active_boost_until(self, job_id: uuid.UUID, tier: str, at: datetime) -> datetime | None: ...
    def insert_boost_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        job_id: uuid.UUID,
        tier: str,
        amount_paise: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
    ) -> None: ...
    def insert_boost(
        self,
        boost_id: uuid.UUID,
        job_id: uuid.UUID,
        order_id: uuid.UUID,
        tier: str,
        starts_at: datetime,
        ends_at: datetime,
    ) -> bool: ...
    def add_ledger(self, lines: list[LedgerLine]) -> None: ...


class BoostUnitOfWork(Protocol):
    @property
    def payments(self) -> BoostStore: ...
    @property
    def outbox(self) -> Any: ...
    def __enter__(self) -> BoostUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


class PriceNotSet(Conflict):
    code = "PRICE_NOT_SET"


class PriceBook(Protocol):
    def current(self, kind: str, category: str, at: datetime) -> Any: ...


# ---------------------------------------------------------------- results
@dataclass(frozen=True)
class BoostOrderResult:
    order_id: uuid.UUID
    job_id: uuid.UUID
    tier: str
    gateway: str
    gateway_order_id: str
    amount_paise: int
    currency: str
    status: str  # created | paid | expired | refunded
    active: bool
    payment_session_id: str | None = None


def _result(o: Any, active: bool) -> BoostOrderResult:
    return BoostOrderResult(
        order_id=o.id,
        job_id=o.job_id,
        tier=o.boost_tier,
        gateway=o.gateway,
        gateway_order_id=o.gateway_order_id or "",
        amount_paise=o.amount_paise,
        currency="INR",
        status=o.status,
        active=active,
    )


# ---------------------------------------------------------------- create / poll
@dataclass
class CreateBoost:
    uow_factory: Callable[[], BoostUnitOfWork]
    prices: PriceBook
    gateways: GatewayFactory
    jobs: JobFactsLookup
    clock: Clock

    def __call__(
        self, user_id: uuid.UUID, job_id: uuid.UUID, tier: str, idempotency_key: str
    ) -> BoostOrderResult:
        if tier not in BOOST_TIERS:
            raise DomainError(f"unknown boost tier {tier!r}")
        job = self.jobs(job_id)
        if job is None or job.client_id != user_id:
            raise NotFound("job")  # same answer for "not yours": no probing
        now = self.clock.now()
        window = boost_window(tier, job, now)
        if window is None or window[1] - now < MIN_RUNWAY:
            if tier == "urgent" and job.status == "open" and job.starts_at - now > URGENT_WINDOW:
                raise BoostNotAllowed("URGENT is only for jobs starting within 24 hours (BR-18)")
            raise BoostNotAllowed("this job can no longer be boosted")

        resumed: BoostOrderResult | None = None
        with self.uow_factory() as uow:
            same_key = uow.payments.order_by_key(user_id, idempotency_key)
            if same_key is not None:
                resumed = _result(same_key, uow.payments.active_boost(job_id, tier, now))
            elif uow.payments.active_boost(job_id, tier, now):
                raise AlreadyBoosted(f"this job already has an active {tier} boost")
            else:
                live = uow.payments.live_boost_order(job_id, tier)
                if live is not None and live.status == "created":
                    resumed = _result(live, False)
        if resumed is not None:
            return self._ready(resumed)

        price = self.prices.current(f"boost_{tier}", job.category, now)
        if price is None:
            raise PriceNotSet(f"no {tier} boost price for {job.category!r} yet")
        order_id = new_id()
        # no DB tx open
        gw_order = self.gateways.get().create_order(price, receipt=str(order_id), payer=user_id)

        with self.uow_factory() as uow:
            uow.payments.insert_boost_order(
                order_id,
                user_id,
                job_id,
                tier,
                price.paise,
                gw_order.gateway,
                gw_order.gateway_order_id,
                idempotency_key,
            )
            uow.commit()
        with self.uow_factory() as uow:
            order = uow.payments.live_boost_order(job_id, tier)
            if order is None:
                raise Conflict("could not create the boost order, try again")
            result = _result(order, False)
        return self._ready(result, gw_order)

    def _ready(self, r: BoostOrderResult, fresh: GatewayOrder | None = None) -> BoostOrderResult:
        session = session_for(self.gateways, r.gateway, r.gateway_order_id, r.status, fresh)
        return replace(r, payment_session_id=session)


@dataclass
class GetBoost:
    uow_factory: Callable[[], BoostUnitOfWork]
    clock: Clock

    def __call__(self, user_id: uuid.UUID, order_id: uuid.UUID) -> BoostOrderResult:
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id)
            if order is None or order.user_id != user_id or order.kind != "boost":
                raise NotFound("boost order")
            active = order.status == "paid" and uow.payments.active_boost(
                order.job_id, order.boost_tier, self.clock.now()
            )
            return _result(order, active)


@dataclass(frozen=True)
class BoostOption:
    """What the client's boost screen shows for one tier (F5.1)."""

    tier: str
    price_paise: int | None  # None = no price set for this category yet
    available: bool  # can be bought right now
    reason: str | None  # why not: active | pending | not_open | invite_only | starts_too_late |
    # too_short | no_price
    active_until: datetime | None
    pending_order_id: uuid.UUID | None  # an order created but not paid yet (resume it)


@dataclass
class BoostOptions:
    """F5.1: the client's view of both tiers for one job, so the app never offers a boost
    the server would refuse, and shows a pending or running one after an app restart."""

    uow_factory: Callable[[], BoostUnitOfWork]
    prices: PriceBook
    jobs: JobFactsLookup
    clock: Clock

    def __call__(self, user_id: uuid.UUID, job_id: uuid.UUID) -> list[BoostOption]:
        job = self.jobs(job_id)
        if job is None or job.client_id != user_id:
            raise NotFound("job")
        now = self.clock.now()
        out: list[BoostOption] = []
        with self.uow_factory() as uow:
            for tier in BOOST_TIERS:
                price = self.prices.current(f"boost_{tier}", job.category, now)
                until = uow.payments.active_boost_until(job_id, tier, now)
                live = uow.payments.live_boost_order(job_id, tier)
                pending = live.id if live is not None and live.status == "created" else None
                window = boost_window(tier, job, now)
                reason: str | None = None
                if until is not None:
                    reason = "active"
                elif pending is not None:
                    reason = "pending"
                elif job.status != "open" or job.ends_at <= now:
                    reason = "not_open"
                elif job.hidden:
                    reason = "hidden"
                elif job.public_from is not None and now < job.public_from:
                    reason = "invite_only"
                elif tier == "urgent" and job.starts_at - now > URGENT_WINDOW:
                    reason = "starts_too_late"
                elif window is None or window[1] - now < MIN_RUNWAY:
                    reason = "too_short"
                elif price is None:
                    reason = "no_price"
                out.append(
                    BoostOption(
                        tier=tier,
                        price_paise=None if price is None else price.paise,
                        # a pending order can be resumed: buying again returns the same order
                        available=reason in (None, "pending"),
                        reason=reason,
                        active_until=until,
                        pending_order_id=pending,
                    )
                )
        return out


# ---------------------------------------------------------------- grant (from _grant)
def grant_boost(
    uow: Any,
    order: Any,
    amount_paise: int,
    jobs: JobFactsLookup | None,
    now: datetime,
    refund: Callable[[uuid.UUID], bool],
) -> str:
    """The boost order was just marked paid (caller's transaction). Post the ledger, then
    either start the boost (+ ``JobBoosted``) or, if the job closed while the client was
    paying, refund in full: we never keep money for a boost that cannot run."""
    lines = build_sale_ledger(new_id(), order.id, amount_paise, "revenue_boost")
    if not is_ledger_balanced(lines):
        raise DomainError("unbalanced ledger lines")
    uow.payments.add_ledger(lines)
    job = jobs(order.job_id) if jobs is not None else None
    window = boost_window(order.boost_tier, job, now) if job is not None else None
    if window is None:
        refund(order.id)
        return "refund_scheduled"
    starts_at, ends_at = window
    if uow.payments.insert_boost(new_id(), order.job_id, order.id, order.boost_tier, *window):
        uow.outbox.add(
            [
                DomainEvent(
                    "JobBoosted",
                    order.job_id,
                    {
                        "job_id": str(order.job_id),
                        "tier": order.boost_tier,
                        "order_id": str(order.id),
                        "starts_at": starts_at.isoformat(),
                        "ends_at": ends_at.isoformat(),
                    },
                )
            ]
        )
    return "boosted"
