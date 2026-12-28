"""Phase 3b: refunds (BR-12, doc 8 sagas 1-2, doc 4 two-person rule).

Two ways a refund is born:
* **system** (policy, no human): ``JobCancelled`` lists the applications that were already
  unlocked -> each one's unlock fee is refunded in full (BR-12). Also saga 2: money that
  arrives for an application that was already closed is refunded instead of unlocking.
  System refunds start 'approved'.
* **manual** (staff): one admin requests, a DIFFERENT admin approves (two-person rule,
  checked here AND by a DB CHECK constraint). Starts 'requested'.

Either way, the worker's ``ProcessRefunds`` sends approved refunds to the gateway: one per
transaction, row locked with SKIP LOCKED, our refund id as the gateway receipt (so a retry
after a crash can't pay out twice). Failure -> retry next run; after 5 failures -> 'failed',
which is the admin refund queue. Accepted but not finished (Cashfree) -> stays 'approved' with
the gateway's id until ``CheckPendingRefunds`` hears how it ended. Success -> 'processed',
balanced ledger lines, order 'refunded', and ``RefundIssued`` (Notifications tells the
freelancer). A plan payment refunded in full also takes its unused days back, at that moment.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from gigssy.modules.payments.application.plan import PlanStore, take_back_plan_days
from gigssy.modules.payments.domain.models import (
    GatewayFactory,
    GatewayRefund,
    GatewayUnavailable,
    PendingRefundGateway,
    build_refund_ledger,
)
from gigssy.shared.audit import AuditEntry, AuditWriter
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

MAX_REFUND_ATTEMPTS = 5  # doc 8 saga 1
REFUSED_BY_GATEWAY = "the gateway cancelled or rejected this refund"
MANUAL_REASONS = frozenset({"client_cancelled", "no_show", "duplicate", "goodwill", "other"})


class TwoPersonRule(Forbidden):
    code = "TWO_PERSON_RULE"


class RefundsStore(Protocol):
    def captured_for_application(self, application_id: uuid.UUID) -> Any: ...
    def captured_for_order(self, order_id: uuid.UUID) -> Any: ...
    def captured_for_update(self, payment_id: uuid.UUID) -> Any: ...
    def insert(
        self,
        refund_id: uuid.UUID,
        payment_id: uuid.UUID,
        amount_paise: int,
        reason: str,
        *,
        source: str,
        requested_by: uuid.UUID | None,
    ) -> bool: ...
    def get_for_update(self, refund_id: uuid.UUID) -> Any: ...
    def next_to_process(self) -> Any: ...
    def waiting_at_gateway(self) -> list[Any]: ...
    def set_status(self, refund_id: uuid.UUID, status: str, **cols: Any) -> None: ...
    def record_failure(self, refund_id: uuid.UUID, error: str, give_up_after: int) -> int: ...
    def settle_order(self, payment_id: uuid.UUID, order_id: uuid.UUID) -> bool: ...


class RefundsUnitOfWork(Protocol):
    @property
    def refunds(self) -> RefundsStore: ...
    @property
    def payments(self) -> Any: ...
    @property
    def plan(self) -> PlanStore: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> RefundsUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], RefundsUnitOfWork]


def _ids(raw: object) -> list[uuid.UUID]:
    return [uuid.UUID(x) for x in str(raw or "").split(",") if x.strip()]


class HasRefunds(Protocol):
    @property
    def refunds(self) -> RefundsStore: ...


def schedule_system_refund(uow: HasRefunds, application_id: uuid.UUID, reason: str) -> bool:
    """Full refund of an application's unlock payment. Caller owns the transaction."""
    captured = uow.refunds.captured_for_application(application_id)
    if captured is None:
        return False  # nothing was paid: nothing to give back
    remaining = captured.amount_paise - captured.refunded_paise
    if remaining <= 0:
        return False
    return uow.refunds.insert(
        new_id(), captured.payment_id, remaining, reason, source="system", requested_by=None
    )


def schedule_order_refund(uow: HasRefunds, order_id: uuid.UUID, reason: str) -> bool:
    """Full refund of whatever was captured on one order (used for boosts that can't run)."""
    captured = uow.refunds.captured_for_order(order_id)
    if captured is None:
        return False
    remaining = captured.amount_paise - captured.refunded_paise
    if remaining <= 0:
        return False
    return uow.refunds.insert(
        new_id(), captured.payment_id, remaining, reason, source="system", requested_by=None
    )


def schedule_payment_refund(uow: HasRefunds, payment_id: uuid.UUID, reason: str) -> bool:
    """Full refund of ONE payment, picked by id (an order or application may hold more than one
    payment, e.g. a late capture next to a newer order). Caller owns the transaction."""
    captured = uow.refunds.captured_for_update(payment_id)
    if captured is None:
        return False
    remaining = captured.amount_paise - captured.refunded_paise
    if remaining <= 0:
        return False
    return uow.refunds.insert(
        new_id(), captured.payment_id, remaining, reason, source="system", requested_by=None
    )


# ---------------------------------------------------------------- saga 1 (BR-12)
@dataclass
class RefundCancelledJob:
    """JobCancelled -> refund every unlocked application in full. Idempotent: the unique index
    ``refunds_one_system_per_payment`` turns a redelivery into a no-op."""

    uow_factory: UowFactory

    def __call__(self, event: DomainEvent) -> int:
        reason_text = str(event.payload.get("reason", ""))
        reason = "other" if reason_text.startswith("staff") else "client_cancelled"
        created = 0
        with self.uow_factory() as uow:
            for app_id in _ids(event.payload.get("affected_application_ids")):
                created += schedule_system_refund(uow, app_id, reason)
            uow.commit()
        return created


# ---------------------------------------------------------------- the worker
def _record(uow: RefundsUnitOfWork, r: Any, sent: GatewayRefund, now: datetime) -> None:
    """What the gateway says about a refund. Caller holds the row lock and commits."""
    if sent.state == "pending":
        # Still 'approved' ("on the way" for the person), but with the gateway's id: it is not
        # sent again, CheckPendingRefunds asks how it ended.
        uow.refunds.set_status(r.id, "approved", gateway_refund_id=sent.refund_id)
        return
    if sent.state == "failed":
        uow.refunds.set_status(
            r.id, "failed", gateway_refund_id=sent.refund_id, last_error=REFUSED_BY_GATEWAY
        )
        logger.error("refund_refused_by_gateway", extra={"refund_id": str(r.id)})
        return
    uow.refunds.set_status(
        r.id, "processed", gateway_refund_id=sent.refund_id, processed_at=now, last_error=None
    )
    uow.payments.add_ledger(build_refund_ledger(new_id(), r.order_id, r.amount_paise))
    until: datetime | None = None
    if uow.refunds.settle_order(r.payment_id, r.order_id):
        until = take_back_plan_days(uow, r.user_id, r.order_id, now)
    uow.outbox.add(
        [
            DomainEvent(
                "RefundIssued",
                r.id,
                {
                    "refund_id": str(r.id),
                    "order_id": str(r.order_id),
                    "user_id": str(r.user_id),
                    "application_id": str(r.application_id or ""),
                    "amount_paise": str(r.amount_paise),
                    "reason": r.reason,
                    # Only for a plan: its unused days went back too.
                    **({"plan_until": until.isoformat()} if until else {}),
                },
            )
        ]
    )


@dataclass
class ProcessRefunds:
    uow_factory: UowFactory
    gateways: GatewayFactory
    clock: Clock
    batch: int = 50

    def __call__(self) -> dict[str, int]:
        counts = {"processed": 0, "pending": 0, "retry_later": 0, "failed": 0}
        for _ in range(self.batch):
            with self.uow_factory() as uow:
                r = uow.refunds.next_to_process()
                if r is None:
                    break
                try:
                    sent = self.gateways.get(r.gateway).refund(
                        r.gateway_payment_id,
                        Money(r.amount_paise),
                        receipt=str(r.id),
                        gateway_order_id=r.gateway_order_id,
                    )
                except (GatewayUnavailable, KeyError) as exc:
                    attempts = uow.refunds.record_failure(r.id, repr(exc), MAX_REFUND_ATTEMPTS)
                    uow.commit()
                    if attempts >= MAX_REFUND_ATTEMPTS:
                        counts["failed"] += 1
                        logger.error("refund_failed_to_admin_queue", extra={"refund_id": str(r.id)})
                    else:
                        counts["retry_later"] += 1
                    # A gateway that's down now will likely be down for the next one too.
                    break
                _record(uow, r, sent, self.clock.now())
                uow.commit()
                counts[sent.state] += 1
        return {k: v for k, v in counts.items() if v}


@dataclass
class CheckPendingRefunds:
    """Every 15 minutes: how did the refunds end that the gateway only accepted? Nobody is told
    their money is back, and nothing is booked, before the gateway says so."""

    uow_factory: UowFactory
    gateways: GatewayFactory
    clock: Clock

    def __call__(self) -> dict[str, int]:
        counts = {"processed": 0, "failed": 0, "pending": 0}
        with self.uow_factory() as uow:
            waiting = uow.refunds.waiting_at_gateway()
        for r in waiting:
            try:
                gateway = self.gateways.get(r.gateway)
            except KeyError:  # switched off
                counts["pending"] += 1
                continue
            if not isinstance(gateway, PendingRefundGateway):
                counts["pending"] += 1
                continue
            try:
                now_is = gateway.fetch_refund(r.gateway_order_id, str(r.id))
            except GatewayUnavailable:
                logger.warning("pending_refunds_not_checked", extra={"waiting": len(waiting)})
                break  # down for this one, down for the next
            if now_is is None or now_is.state == "pending":
                counts["pending"] += 1
                continue
            with self.uow_factory() as uow:  # the gateway was asked with no lock held
                row = uow.refunds.get_for_update(r.id)
                if row.status == "approved" and row.gateway_refund_id is not None:
                    _record(uow, row, now_is, self.clock.now())
                    uow.commit()
                    counts[now_is.state] += 1
        return {k: v for k, v in counts.items() if v}


# ---------------------------------------------------------------- manual (staff)
@dataclass(frozen=True)
class RefundView:
    refund_id: uuid.UUID
    status: str


@dataclass
class ManualRefunds:
    uow_factory: UowFactory

    def request(
        self,
        staff_id: uuid.UUID,
        payment_id: uuid.UUID,
        amount_paise: int,
        reason: str,
        note: str,
        ip: str | None,
    ) -> RefundView:
        if reason not in MANUAL_REASONS:
            raise DomainError(f"unknown refund reason {reason!r}")
        with self.uow_factory() as uow:
            captured = uow.refunds.captured_for_update(payment_id)  # lock: no double refund
            if captured is None:
                raise NotFound("captured payment")
            remaining = captured.amount_paise - captured.refunded_paise
            if amount_paise > remaining:
                raise Conflict(f"only {remaining} paise left to refund on this payment")
            refund_id = new_id()
            uow.refunds.insert(
                refund_id, payment_id, amount_paise, reason, source="manual", requested_by=staff_id
            )
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "refund.request",
                    "refund",
                    refund_id,
                    {
                        "payment_id": str(payment_id),
                        "amount_paise": amount_paise,
                        "reason": reason,
                        "note": note,
                    },
                    ip,
                )
            )
            uow.commit()
            return RefundView(refund_id, "requested")

    def decide(
        self, staff_id: uuid.UUID, refund_id: uuid.UUID, approve: bool, ip: str | None
    ) -> RefundView:
        with self.uow_factory() as uow:
            r = uow.refunds.get_for_update(refund_id)
            if r is None:
                raise NotFound("refund")
            if r.status != "requested":
                raise Conflict(f"refund is {r.status}, not waiting for approval")
            if r.requested_by == staff_id:
                raise TwoPersonRule("a second admin must approve; you requested this refund")
            status = "approved" if approve else "rejected"
            uow.refunds.set_status(refund_id, status, approved_by=staff_id)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    f"refund.{'approve' if approve else 'reject'}",
                    "refund",
                    refund_id,
                    {},
                    ip,
                )
            )
            uow.commit()
            return RefundView(refund_id, status)

    def retry(self, staff_id: uuid.UUID, refund_id: uuid.UUID, ip: str | None) -> RefundView:
        """Admin queue: put a 'failed' refund back for the worker (attempts reset)."""
        with self.uow_factory() as uow:
            r = uow.refunds.get_for_update(refund_id)
            if r is None:
                raise NotFound("refund")
            if r.status != "failed":
                raise Conflict(f"only failed refunds can be retried (this one is {r.status})")
            if r.gateway_refund_id is not None:
                # The gateway knows this refund id and has ended it: sending it again changes
                # nothing. The amount is free again, so a new request can be made.
                raise Conflict("the gateway refused this refund; request a new one instead")
            uow.refunds.set_status(refund_id, "approved", attempts=0, last_error=None)
            uow.audit.append(
                AuditEntry(staff_id, "staff", "refund.retry", "refund", refund_id, {}, ip)
            )
            uow.commit()
            return RefundView(refund_id, "approved")
