"""Opening a client's contact, and applying money that arrived (doc 8 sagas, BR-06/07).

* ``CreateUnlock``: an ACCEPTED freelancer opens the contact, free and at once (a ₹0 ``plan``
  order). The plan was needed to apply (plan.py), so nothing is charged here. The fee per
  contact ended on 24 Dec 2026.
* ``HandleWebhook``: only a correctly SIGNED webhook counts as money (BR-07). Payment, order
  status, balanced ledger lines and what was bought (plan days, a boost) commit together.
* ``Reconcile`` (every 15 min): orders still 'created' after 15 minutes are checked with the
  gateway; a capture goes through the very same ``_grant``. After 24 h unpaid -> expired.

``_grant`` still knows the old paid contact orders: a late payment on one opens the contact if
it isn't open yet, and is refunded in full otherwise.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.boosts import JobFactsLookup, grant_boost
from gigssy.modules.payments.application.plan import (
    AccessBook,
    apply_subscription_event,
    grant_plan_order,
    open_contact,
)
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
    SubscriptionEvent,
    build_sale_ledger,
    is_ledger_balanced,
)
from gigssy.shared.audit import AuditEntry
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Forbidden,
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


class WorkerSuspended(Forbidden):
    code = "ACCOUNT_SUSPENDED"


class NotAccepted(Conflict):
    code = "NOT_ACCEPTED"


class JobClosed(Conflict):
    """The gig is completed, cancelled or expired: its contact can't be opened any more."""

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


class PaymentsStore(Protocol):
    def live_unlock_order(self, application_id: uuid.UUID) -> Any: ...
    def order_by_key(self, user_id: uuid.UUID, key: str) -> Any: ...
    def order(self, order_id: uuid.UUID) -> Any: ...
    def order_for_update(self, gateway: str, gateway_order_id: str) -> Any: ...
    def active_boost(self, job_id: uuid.UUID, tier: str, at: datetime) -> bool: ...
    def mark_paid(self, order_id: uuid.UUID, at: datetime) -> None: ...
    def mark_failed(self, order_id: uuid.UUID) -> None: ...
    def expire(self, order_id: uuid.UUID) -> None: ...
    def stale_created_orders(
        self,
        older_than: datetime,
        limit: int,
        after: tuple[datetime, uuid.UUID] | None = None,
    ) -> list[Any]: ...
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
    @property
    def plan(self) -> Any: ...
    @property
    def audit(self) -> Any: ...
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


# ---------------------------------------------------------------- open the contact
@dataclass
class CreateUnlock:
    uow_factory: Callable[[], PaymentsUnitOfWork]
    facts: ApplicationFactsLookup
    clock: Clock
    is_suspended: Callable[[uuid.UUID], bool]

    def __call__(
        self, user_id: uuid.UUID, application_id: uuid.UUID, idempotency_key: str
    ) -> UnlockOrderResult:
        facts = self.facts(application_id)
        if facts is None:
            raise NotFound("application")
        if facts.freelancer_id != user_id:
            raise Forbidden("only the accepted freelancer can open this contact")
        if self.is_suspended(user_id):
            raise WorkerSuspended("your account is suspended")
        with self.uow_factory() as uow:
            same_key = uow.payments.order_by_key(user_id, idempotency_key)
            if same_key is not None:
                if same_key.application_id != application_id:
                    raise Conflict("this Idempotency-Key was already used for something else")
                if same_key.status == "paid":  # a double tap / retry: the same answer
                    return _result(same_key, uow.payments.is_unlocked(application_id))
                idempotency_key = str(new_id())  # an old fee order that was never paid
            if facts.status == "unlocked":
                raise AlreadyUnlocked("contact already open")
            if facts.status != "accepted":
                raise NotAccepted("the client must accept you first (BR-06)")
            if facts.job_status not in JOB_LIVE:
                raise JobClosed("this gig is already finished or cancelled")
            live = uow.payments.live_unlock_order(application_id)
            if live is not None and live.status == "paid":
                raise AlreadyUnlocked("contact already open")
            if live is not None:
                # From before contacts were free. If it is paid after all, _grant refunds it.
                uow.payments.expire(live.id)
            order_id = open_contact(
                uow, user_id, application_id, facts.job_id, idempotency_key, self.clock.now()
            )
            uow.commit()
            return _result(uow.payments.order(order_id), True)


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
    plan: AccessBook | None = None,
) -> str:
    """Apply one captured payment (unlock, boost or plan month). Caller owns the transaction.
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
    if order.kind not in _REVENUE:  # a new order kind must get its own branch below
        raise DomainError(f"no grant rule for order kind {order.kind!r}")
    lines = build_sale_ledger(new_id(), order.id, captured.amount.paise, _REVENUE[order.kind])
    if not is_ledger_balanced(lines):  # can't happen; a money bug must stop here, loudly
        raise DomainError("unbalanced ledger lines")
    ids = {"order_id": str(order.id), "gateway_payment_id": captured.gateway_payment_id}

    if captured.amount.paise != order.amount_paise:
        # Never grant on a partial or different amount. The order is closed as 'failed' so
        # reconciliation stops asking and the person can start a fresh order.
        uow.payments.add_ledger(lines)
        uow.payments.mark_failed(order.id)
        return _surplus(uow, payment_id, "amount_mismatch", **ids)

    if order.kind == "subscription":
        if plan is None:
            raise DomainError("plan orders need the plan wired (PaymentsServices.plan_book)")
        return grant_plan_order(
            uow,
            plan,
            order,
            payment_id,
            now,
            lambda outcome: _surplus(uow, payment_id, outcome, **ids),
        )

    if order.kind == "boost":
        paid_before = order.status in {"paid", "partially_refunded", "refunded"}
        if not paid_before:
            running = uow.payments.active_boost(order.job_id, order.boost_tier, now)
            uow.payments.mark_paid(order.id, now)
        if paid_before or running:  # one boost at a time: the extra payment goes back
            uow.payments.add_ledger(lines)
            return _surplus(uow, payment_id, "duplicate_paid", **ids)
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
        # The contact is already open: the plan opens it free, or another order did.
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


_REVENUE = {
    "unlock": "revenue_unlock",
    "boost": "revenue_boost",
    "subscription": "revenue_subscription",
}
GRANTED = frozenset(
    {
        "unlocked",
        "boosted",
        "duplicate",
        "plan_paid",
        "autopay_active",
        "autopay_halted",
        "autopay_cancelled",
        "ignored",
    }
)


@dataclass
class HandleWebhook:
    uow_factory: Callable[[], PaymentsUnitOfWork]
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock
    jobs: JobFactsLookup | None = None
    plan: AccessBook | None = None

    def __call__(
        self,
        provider: str,
        body: bytes,
        signature: str,
        event_id: str | None = None,
        timestamp: str = "",
    ) -> str:
        try:
            gateway = self.gateways.get(provider)
        except KeyError:
            raise NotFound("payment provider") from None
        try:
            captured = gateway.parse_webhook(body, signature, event_id, timestamp)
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
        if isinstance(captured, SubscriptionEvent):
            return self._subscription(captured)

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
            outcome = _grant(uow, captured, self.facts, self.clock.now(), self.jobs, self.plan)
            if outcome not in GRANTED:
                uow.payments.note_webhook_error(captured.gateway, captured.event_id, outcome)
            uow.commit()
            return outcome

    def _subscription(self, ev: SubscriptionEvent) -> str:
        """Auto-pay: mandate approved, a month charged, charges halted, or cancelled."""
        if self.plan is None:
            raise DomainError("auto-pay webhooks need the plan wired")
        plan = self.plan
        with self.uow_factory() as uow:
            payload: dict[str, Any] = {"subscription_id": ev.subscription_id, "kind": ev.kind}
            if ev.payment is not None:
                payload |= {
                    "payment_id": ev.payment.gateway_payment_id,
                    "amount_paise": ev.payment.amount.paise,
                }
            if not uow.payments.record_webhook(
                new_id(), ev.gateway, ev.event_id, f"subscription.{ev.kind}", True, payload
            ):
                return "duplicate"
            outcome = apply_subscription_event(
                uow,
                plan,
                ev,
                self.clock.now(),
                lambda payment_id: schedule_payment_refund(uow, payment_id, "other"),
            )
            if outcome not in GRANTED:
                uow.payments.note_webhook_error(ev.gateway, ev.event_id, outcome)
            uow.commit()
            return outcome


class GatewayDown(DomainError):
    """The payment company didn't answer: nothing is known, nothing was changed."""

    code = "GATEWAY_UNAVAILABLE"
    http_status = 503


@dataclass
class CheckOrder:
    """Staff ask the payment company about ONE order now (A8), instead of waiting for the
    15-minute check. Same rule as there (``_grant``), so a webhook or the check arriving at the
    same moment changes nothing: the payment row is unique. An expired order can be asked too:
    the check gives up after 24 h, a bank sometimes later. Never expires an order itself."""

    uow_factory: Callable[[], PaymentsUnitOfWork]
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock
    jobs: JobFactsLookup | None
    plan: AccessBook

    def __call__(self, staff_id: uuid.UUID, order_id: uuid.UUID, ip: str | None) -> str:
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id)
        if order is None:
            raise NotFound("order")
        if order.user_id == staff_id:
            raise Forbidden("you can't decide about your own account")
        if order.status not in {"created", "expired"}:
            raise Conflict(f"this order is already {order.status.replace('_', ' ')}")
        if order.gateway_order_id is None:
            raise Conflict("this order never reached the payment company")
        try:
            gateway = self.gateways.get(order.gateway)
        except KeyError:
            raise Conflict(f"payments with {order.gateway} are switched off") from None
        try:
            captured = gateway.fetch_capture(order.gateway_order_id)  # no lock held meanwhile
        except GatewayUnavailable:
            raise GatewayDown("the payment company didn't answer, try again later") from None
        with self.uow_factory() as uow:
            outcome = "not_paid"
            if captured is not None:
                outcome = _grant(uow, captured, self.facts, self.clock.now(), self.jobs, self.plan)
            data = {"outcome": outcome, "user_id": str(order.user_id)}
            uow.audit.append(
                AuditEntry(staff_id, "staff", "order.check", "order", order_id, data, ip)
            )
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
    plan: AccessBook | None = None
    # Up to 20 pages (2,000 orders) per run. Every unpaid order is under 24 h old (older ones
    # expire here), so this covers 2,000 waiting checkouts a day before a run has to stop early.
    max_pages: int = 20

    def __call__(self) -> dict[str, int]:
        now = self.clock.now()
        counts = {"unlocked": 0, "boosted": 0, "plan_paid": 0, "expired": 0, "still_pending": 0}
        after: tuple[datetime, uuid.UUID] | None = None
        for _ in range(self.max_pages):
            with self.uow_factory() as uow:
                page = uow.payments.stale_created_orders(now - RECONCILE_AFTER, self.batch, after)
            self._check(page, now, counts)
            if len(page) < self.batch:
                break
            after = (page[-1].created_at, page[-1].id)
        else:
            # Fixed 22 Dec 2026: this used to read only the 100 oldest, so 100 orders still
            # waiting blocked every newer one until they expired a day later.
            logger.warning(
                "reconcile_stopped_early", extra={"checked": self.max_pages * self.batch}
            )
        return {k: v for k, v in counts.items() if v}

    def _check(self, page: list[Any], now: datetime, counts: dict[str, int]) -> None:
        for order in page:
            try:
                gateway = self.gateways.get(order.gateway)
            except KeyError:
                # Its gateway has been switched off: nobody can say if it was paid. Close it after
                # the usual 24 h, or it would block this application for good. A payment that
                # still turns up is handled like any late one.
                if now - order.created_at > EXPIRE_UNPAID_AFTER:
                    logger.warning("order_expired_gateway_off", extra={"order_id": str(order.id)})
                    with self.uow_factory() as uow:
                        uow.payments.expire(order.id)
                        uow.commit()
                    counts["expired"] += 1
                else:
                    counts["still_pending"] += 1
                continue
            try:
                captured = gateway.fetch_capture(order.gateway_order_id)
            except GatewayUnavailable:
                counts["still_pending"] += 1
                continue  # try again in 15 minutes
            with self.uow_factory() as uow:
                if captured is not None:
                    outcome = _grant(uow, captured, self.facts, now, self.jobs, self.plan)
                    if outcome in counts:
                        counts[outcome] += 1
                elif now - order.created_at > EXPIRE_UNPAID_AFTER:
                    uow.payments.expire(order.id)
                    counts["expired"] += 1
                else:
                    counts["still_pending"] += 1
                uow.commit()
