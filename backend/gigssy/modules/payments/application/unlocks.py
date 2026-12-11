"""Phase 3a: the money path for "pay to unlock" (doc 3 core loop, doc 8 sagas, BR-06/07/09).

1. ``CreateUnlock``: an ACCEPTED freelancer asks to unlock; price from the price book; an order
   at the gateway; one live order per application (a double tap returns the same order).
2. The app opens the gateway checkout. Its "success" callback is NEVER trusted.
3. ``HandleWebhook``: only a correctly SIGNED webhook grants the unlock (BR-07). Payment,
   order status, balanced ledger lines, the unlock row and ``ContactUnlocked`` commit together.
4. ``GetUnlock``: the app polls every 2 s for up to 30 s (doc 3).
5. ``Reconcile`` (every 15 min): orders still 'created' after 15 minutes are checked with the
   gateway; a capture goes through the very same ``_grant``. After 24 h unpaid -> expired.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.boosts import JobFactsLookup, grant_boost
from gigssy.modules.payments.application.refunds import (
    RefundsStore,
    schedule_order_refund,
    schedule_payment_refund,
)
from gigssy.modules.payments.domain.models import (
    CapturedPayment,
    GatewayFactory,
    GatewayUnavailable,
    InvalidSignature,
    LedgerLine,
    build_sale_ledger,
    is_ledger_balanced,
)
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Forbidden,
    Money,
    NotFound,
    new_id,
)
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

# The job is still running: an unlock can be bought / granted (BR-06). A completed,
# cancelled or expired job never sells contact access (audit 11 Dec 2026, P4).
JOB_LIVE = frozenset({"open", "filled", "in_progress"})
RECONCILE_AFTER = timedelta(minutes=15)
EXPIRE_UNPAID_AFTER = timedelta(hours=24)


# ---------------------------------------------------------------- errors
class AlreadyUnlocked(Conflict):
    code = "ALREADY_UNLOCKED"


class NotAccepted(Conflict):
    code = "NOT_ACCEPTED"


class PriceNotSet(Conflict):
    code = "PRICE_NOT_SET"


class JobClosed(Conflict):
    """The gig is completed, cancelled or expired: its contact can't be bought any more."""

    code = "JOB_CLOSED"


# ---------------------------------------------------------------- ports
@dataclass(frozen=True)
class ApplicationFacts:
    """What Payments needs to know about an application (supplied by Jobs via composition)."""

    application_id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: str  # pending | accepted | unlocked | ...
    category: str
    city_code: str
    job_status: str = "open"  # open | filled | in_progress | completed | cancelled | expired


ApplicationFactsLookup = Callable[[uuid.UUID], "ApplicationFacts | None"]


class PriceBook(Protocol):
    def current(self, kind: str, category: str, at: datetime) -> Money | None: ...


class OrderView(Protocol):
    id: uuid.UUID
    user_id: uuid.UUID
    application_id: uuid.UUID | None
    amount_paise: int
    gateway: str
    gateway_order_id: str | None
    status: str
    created_at: datetime


class PaymentsStore(Protocol):
    def live_unlock_order(self, application_id: uuid.UUID) -> Any: ...
    def order_by_key(self, user_id: uuid.UUID, key: str) -> Any: ...
    def order(self, order_id: uuid.UUID) -> Any: ...
    def order_for_update(self, gateway: str, gateway_order_id: str) -> Any: ...
    def insert_unlock_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        amount_paise: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
    ) -> None: ...
    def mark_paid(self, order_id: uuid.UUID, at: datetime) -> None: ...
    def mark_failed(self, order_id: uuid.UUID) -> None: ...
    def expire(self, order_id: uuid.UUID) -> None: ...
    def stale_created_orders(self, older_than: datetime, limit: int) -> list[Any]: ...
    def record_webhook(
        self,
        event_uuid: uuid.UUID,
        gateway: str,
        event_id: str,
        event_type: str,
        signature_ok: bool,
        payload: dict[str, Any],
        error: str | None = None,
    ) -> bool: ...
    def note_webhook_error(self, gateway: str, event_id: str, error: str) -> None: ...
    def insert_payment(
        self,
        payment_id: uuid.UUID,
        order_id: uuid.UUID,
        gateway_payment_id: str,
        amount_paise: int,
        at: datetime,
    ) -> bool: ...
    def insert_unlock(
        self,
        unlock_id: uuid.UUID,
        application_id: uuid.UUID,
        order_id: uuid.UUID,
        freelancer_id: uuid.UUID,
        job_id: uuid.UUID,
    ) -> bool: ...
    def is_unlocked(self, application_id: uuid.UUID) -> bool: ...
    def add_ledger(self, lines: list[LedgerLine]) -> None: ...


class Outbox(Protocol):
    def add(self, events: list[DomainEvent]) -> None: ...


class PaymentsUnitOfWork(Protocol):
    @property
    def payments(self) -> PaymentsStore: ...
    @property
    def refunds(self) -> RefundsStore: ...
    @property
    def outbox(self) -> Outbox: ...
    def __enter__(self) -> PaymentsUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


# ---------------------------------------------------------------- results
@dataclass(frozen=True)
class UnlockOrderResult:
    order_id: uuid.UUID
    application_id: uuid.UUID
    gateway: str
    gateway_order_id: str
    amount_paise: int
    currency: str
    status: str  # created | paid
    unlocked: bool


def _result(o: Any, unlocked: bool) -> UnlockOrderResult:
    return UnlockOrderResult(
        order_id=o.id,
        application_id=o.application_id,
        gateway=o.gateway,
        gateway_order_id=o.gateway_order_id or "",
        amount_paise=o.amount_paise,
        currency="INR",
        status=o.status,
        unlocked=unlocked,
    )


# ---------------------------------------------------------------- 1. create order
@dataclass
class CreateUnlock:
    uow_factory: Callable[[], PaymentsUnitOfWork]
    prices: PriceBook
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock

    def __call__(
        self, user_id: uuid.UUID, application_id: uuid.UUID, idempotency_key: str
    ) -> UnlockOrderResult:
        facts = self.facts(application_id)
        if facts is None:
            raise NotFound("application")
        if facts.freelancer_id != user_id:
            raise Forbidden("only the accepted freelancer can unlock this contact")
        if facts.status == "unlocked":
            raise AlreadyUnlocked("contact already unlocked")
        if facts.status != "accepted":
            raise NotAccepted("the client must accept you before you can unlock (BR-06)")
        if facts.job_status not in JOB_LIVE:
            raise JobClosed("this gig is already finished or cancelled")

        with self.uow_factory() as uow:  # double tap / retry: hand back the same order
            same_key = uow.payments.order_by_key(user_id, idempotency_key)
            if same_key is not None:
                return _result(same_key, uow.payments.is_unlocked(application_id))
            live = uow.payments.live_unlock_order(application_id)
            if live is not None and live.status == "created":
                return _result(live, False)
            if live is not None:
                raise AlreadyUnlocked("contact already unlocked")

        now = self.clock.now()
        price = self.prices.current("unlock", facts.category, now)
        if price is None:
            raise PriceNotSet(f"no unlock price for {facts.category!r} yet")
        gateway = self.gateways.get()
        order_id = new_id()
        # Network call OUTSIDE any DB transaction: never hold locks while a vendor is slow.
        gw_order = gateway.create_order(price, receipt=str(order_id))

        with self.uow_factory() as uow:
            # If a second tap won the race, this inserts nothing (orders_one_live_unlock) and
            # we return the winner below; the extra gateway order simply expires unpaid.
            uow.payments.insert_unlock_order(
                order_id,
                user_id,
                application_id,
                price.paise,
                gw_order.gateway,
                gw_order.gateway_order_id,
                idempotency_key,
            )
            uow.commit()
        with self.uow_factory() as uow:
            order = uow.payments.live_unlock_order(application_id)
            if order is None:
                raise Conflict("could not create the unlock order, try again")
            return _result(order, order.status == "paid")


# ---------------------------------------------------------------- 4. poll
@dataclass
class GetUnlock:
    uow_factory: Callable[[], PaymentsUnitOfWork]

    def __call__(self, user_id: uuid.UUID, order_id: uuid.UUID) -> UnlockOrderResult:
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id)
            if order is None or order.user_id != user_id or order.application_id is None:
                raise NotFound("unlock order")  # same answer for "not yours": no probing
            return _result(order, uow.payments.is_unlocked(order.application_id))


# ---------------------------------------------------------------- 3 + 5. grant (shared)
def _surplus(uow: PaymentsUnitOfWork, payment_id: uuid.UUID, outcome: str, **extra: str) -> str:
    """Money we must not keep: refund this exact payment in full and tell the admins
    (logged as an error, and the outcome is noted on the webhook row)."""
    reason = "duplicate" if outcome == "duplicate_paid" else "other"
    schedule_payment_refund(uow, payment_id, reason)
    logger.error("payment_refund_scheduled", extra={"outcome": outcome, **extra})
    return outcome


def _grant(
    uow: PaymentsUnitOfWork,
    captured: CapturedPayment,
    facts: ApplicationFactsLookup,
    now: datetime,
    jobs: JobFactsLookup | None = None,
) -> str:
    """Apply one captured payment (unlock or boost). Caller owns the transaction.
    Returns an outcome label.

    Every captured payment we can tie to an order is recorded (payment row + sale ledger).
    If it can't buy anything (wrong amount, a second payment for the same unlock, an
    application or job that closed), it is refunded in full: we never keep money for nothing.
    """
    order = uow.payments.order_for_update(captured.gateway, captured.gateway_order_id)
    if order is None:
        return "unknown_order"
    payment_id = new_id()
    if not uow.payments.insert_payment(
        payment_id, order.id, captured.gateway_payment_id, captured.amount.paise, now
    ):
        return "duplicate"  # same payment already applied (webhook vs reconciliation)
    revenue = "revenue_boost" if order.kind == "boost" else "revenue_unlock"
    lines = build_sale_ledger(new_id(), order.id, captured.amount.paise, revenue)
    if not is_ledger_balanced(lines):  # can't happen; a money bug must stop here, loudly
        raise DomainError("unbalanced ledger lines")
    ids = {"order_id": str(order.id), "gateway_payment_id": captured.gateway_payment_id}

    if captured.amount.paise != order.amount_paise:
        # Never grant on a partial or different amount. The order is closed as 'failed' so
        # reconciliation stops asking and the person can start a fresh order.
        uow.payments.add_ledger(lines)
        uow.payments.mark_failed(order.id)
        return _surplus(uow, payment_id, "amount_mismatch", **ids)

    if order.kind == "boost":
        uow.payments.mark_paid(order.id, now)
        return grant_boost(
            uow,
            order,
            captured.amount.paise,
            jobs,
            now,
            lambda order_id: schedule_order_refund(uow, order_id, "other"),
        )

    uow.payments.add_ledger(lines)
    live = uow.payments.live_unlock_order(order.application_id)
    if live is not None and live.id != order.id:
        if live.status != "created":
            # A late capture on an old (expired) order after another order was already paid:
            # the contact is bought once, this second payment goes back.
            return _surplus(uow, payment_id, "duplicate_paid", **ids)
        uow.payments.expire(live.id)  # the newer order is still unpaid: this payment wins
    if uow.payments.is_unlocked(order.application_id):
        # Same contact already unlocked (another order, or a free credit).
        return _surplus(uow, payment_id, "duplicate_paid", **ids)
    uow.payments.mark_paid(order.id, now)
    f = facts(order.application_id)
    if f is None:
        return _surplus(uow, payment_id, "paid_application_missing", **ids)
    if f.status not in {"accepted", "unlocked"} or f.job_status not in JOB_LIVE:
        # Doc 8 saga 2: the money arrived after the application or the job was closed (job
        # cancelled or completed, freelancer withdrew before paying). Never unlock: refund.
        schedule_payment_refund(uow, payment_id, "other")
        return "refund_scheduled"
    if uow.payments.insert_unlock(new_id(), f.application_id, order.id, f.freelancer_id, f.job_id):
        uow.outbox.add(
            [
                DomainEvent(
                    "ContactUnlocked",
                    f.application_id,
                    {
                        "application_id": str(f.application_id),
                        "job_id": str(f.job_id),
                        "freelancer_id": str(f.freelancer_id),
                        "order_id": str(order.id),
                    },
                )
            ]
        )
    return "unlocked"


GRANTED = frozenset({"unlocked", "boosted", "duplicate"})


@dataclass
class HandleWebhook:
    uow_factory: Callable[[], PaymentsUnitOfWork]
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock
    jobs: JobFactsLookup | None = None

    def __call__(
        self, provider: str, body: bytes, signature: str, event_id: str | None = None
    ) -> str:
        try:
            gateway = self.gateways.get(provider)
        except KeyError:
            raise NotFound("payment provider") from None
        try:
            captured = gateway.parse_webhook(body, signature, event_id)
        except InvalidSignature:
            # Logged for the admin webhook viewer, then refused. The body can't be trusted,
            # so it gets a fresh id instead of the event id it claims.
            with self.uow_factory() as uow:
                uow.payments.record_webhook(
                    new_id(),
                    provider,
                    f"bad-signature:{new_id()}",
                    "unknown",
                    signature_ok=False,
                    payload={"size_bytes": len(body)},
                    error="invalid signature",
                )
                uow.commit()
            logger.warning("webhook_bad_signature", extra={"provider": provider})
            raise
        if captured is None:
            return "ignored"  # an event type we don't act on (e.g. payment.authorized)

        with self.uow_factory() as uow:
            fresh = uow.payments.record_webhook(
                new_id(),
                captured.gateway,
                captured.event_id,
                "payment.captured",
                signature_ok=True,
                payload={
                    "order_id": captured.gateway_order_id,
                    "payment_id": captured.gateway_payment_id,
                    "amount_paise": captured.amount.paise,
                },
            )
            if not fresh:
                return "duplicate"
            outcome = _grant(uow, captured, self.facts, self.clock.now(), self.jobs)
            if outcome not in GRANTED:
                uow.payments.note_webhook_error(captured.gateway, captured.event_id, outcome)
            uow.commit()
            return outcome


@dataclass
class Reconcile:
    uow_factory: Callable[[], PaymentsUnitOfWork]
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock
    batch: int = 100
    jobs: JobFactsLookup | None = None

    def __call__(self) -> dict[str, int]:
        now = self.clock.now()
        with self.uow_factory() as uow:
            stale = uow.payments.stale_created_orders(now - RECONCILE_AFTER, self.batch)
        counts = {"unlocked": 0, "boosted": 0, "expired": 0, "still_pending": 0}
        for order in stale:
            try:
                captured = self.gateways.get(order.gateway).fetch_capture(order.gateway_order_id)
            except (GatewayUnavailable, KeyError):
                counts["still_pending"] += 1
                continue  # try again in 15 minutes
            with self.uow_factory() as uow:
                if captured is not None:
                    outcome = _grant(uow, captured, self.facts, now, self.jobs)
                    if outcome in counts:
                        counts[outcome] += 1
                elif now - order.created_at > EXPIRE_UNPAID_AFTER:
                    uow.payments.expire(order.id)
                    counts["expired"] += 1
                else:
                    counts["still_pending"] += 1
                uow.commit()
        return {k: v for k, v in counts.items() if v}
