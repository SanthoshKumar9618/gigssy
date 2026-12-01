"""Composition root for Payments (doc 5, DIP).

The gateway factory holds ONE instance per gateway for the process (the fake gateway keeps
its "captured" register in memory; a real client keeps its HTTP pool).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.payments.application.refunds import (
    ManualRefunds,
    ProcessRefunds,
    RefundCancelledJob,
)
from gigssy.modules.payments.application.unlocks import (
    ApplicationFactsLookup,
    CreateUnlock,
    GetUnlock,
    HandleWebhook,
    Reconcile,
)
from gigssy.modules.payments.domain.models import GatewayFactory, PaymentGateway, RazorpayGateway
from gigssy.modules.payments.infra.adapters import FakePaymentGateway
from gigssy.modules.payments.infra.admin_read import SqlPaymentsAdminRead
from gigssy.modules.payments.infra.postgres import SqlPaymentsUoW, SqlPriceBook
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock
from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


logger = get_logger(__name__)


def _razorpay(settings: Settings) -> PaymentGateway:
    try:
        import razorpay  # type: ignore[import-not-found]
    except ImportError as exc:  # SDK not installed until you have Razorpay test keys
        raise RuntimeError("PAYMENT_GATEWAY=razorpay needs `pip install razorpay`") from exc
    client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
    return RazorpayGateway(client, settings.razorpay_webhook_secret.encode())


def build_gateway_factory(settings: Settings) -> GatewayFactory:
    builders: dict[str, Callable[[], PaymentGateway]] = {}
    if settings.is_dev:  # never reachable (not even /webhooks/fake) in staging/production
        fake = FakePaymentGateway(webhook_secret=settings.razorpay_webhook_secret.encode())
        builders["fake"] = lambda: fake
    if settings.payment_gateway == "razorpay":
        real = _razorpay(settings)
        builders["razorpay"] = lambda: real
    return GatewayFactory(builders, default=settings.payment_gateway)


@dataclass
class PaymentsServices:
    session_factory: sessionmaker[Session]
    gateways: GatewayFactory
    facts: ApplicationFactsLookup
    clock: Clock = field(default_factory=SystemClock)

    def __post_init__(self) -> None:
        self.prices = SqlPriceBook(self.session_factory)
        self.admin_read = SqlPaymentsAdminRead(self.session_factory)

    def _uow(self) -> SqlPaymentsUoW:
        return SqlPaymentsUoW(self.session_factory)

    def create_unlock(self) -> CreateUnlock:
        return CreateUnlock(self._uow, self.prices, self.gateways, self.facts, self.clock)

    def get_unlock(self) -> GetUnlock:
        return GetUnlock(self._uow)

    def handle_webhook(self) -> HandleWebhook:
        return HandleWebhook(self._uow, self.gateways, self.facts, self.clock)

    def reconcile(self) -> Reconcile:
        return Reconcile(self._uow, self.gateways, self.facts, self.clock)

    # -- refunds (Phase 3b)
    def manual_refunds(self) -> ManualRefunds:
        return ManualRefunds(self._uow)

    def process_refunds(self) -> ProcessRefunds:
        """Worker, every minute: send approved refunds to the gateway."""
        return ProcessRefunds(self._uow, self.gateways, self.clock)

    def on_job_cancelled(self, event: DomainEvent) -> None:
        """BR-12: client (or staff) cancelled after unlock -> refund the fee in full."""
        RefundCancelledJob(self._uow)(event)

    def is_unlocked(self, application_id: uuid.UUID) -> bool:
        """Public answer for other modules (Chat unmasks contacts after this is True)."""
        with self._uow() as uow:
            return uow.payments.is_unlocked(application_id)

    def check_ledger(self) -> int:
        """Nightly: count transactions whose debits != credits. Must always be 0."""
        bad = self.admin_read.unbalanced()
        if bad:
            logger.error("ledger_unbalanced", extra={"txns": len(bad)})
        return len(bad)


def build_payments(
    settings: Settings, session_factory: sessionmaker[Session], facts: ApplicationFactsLookup
) -> PaymentsServices:
    """``facts`` comes from Jobs (who applied, accepted or not), via the composition root."""
    return PaymentsServices(session_factory, build_gateway_factory(settings), facts)
