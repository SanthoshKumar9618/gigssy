"""Composition root for Payments (doc 5, DIP).

The gateway factory holds ONE instance per gateway for the process (the fake gateway keeps
its "captured" register in memory; a real client keeps its HTTP pool).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from gigssy.modules.payments.application.boosts import (
    BoostOptions,
    CreateBoost,
    GetBoost,
    JobFactsLookup,
)
from gigssy.modules.payments.application.categories import ManageCategories
from gigssy.modules.payments.application.plan import (
    AccessBook,
    BuyPlan,
    CancelAutopay,
    GetPlan,
    GetPlanOrder,
    ManagePlan,
    PlanReminders,
    SetupAutopay,
)
from gigssy.modules.payments.application.pricing import ManagePrices
from gigssy.modules.payments.application.referrals import (
    FinishedGigsLookup,
    JoinedAtLookup,
    Referrals,
    UnlockWithCredit,
)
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
from gigssy.modules.payments.infra.postgres import SqlCatalog, SqlPaymentsUoW, SqlPriceBook
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock
from gigssy.shared.observability import get_logger
from gigssy.shared.resilience import CircuitBreaker, Guarded

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


logger = get_logger(__name__)


# Connect, read (seconds). The SDK sets no timeout: without one a hung Razorpay call holds a
# worker thread forever. Checked against razorpay-python's client.py (18 Dec 2026): it calls
# ``self.session.get/post(...)``, so a default here covers every SDK call.
RAZORPAY_TIMEOUT = (3.05, 10.0)


def _timeout_session() -> Any:
    import requests

    class TimeoutSession(requests.Session):
        def request(self, *args: Any, **kwargs: Any) -> Any:
            kwargs.setdefault("timeout", RAZORPAY_TIMEOUT)
            return super().request(*args, **kwargs)

    return TimeoutSession()


def _razorpay(settings: Settings) -> PaymentGateway:
    try:
        import razorpay  # type: ignore[import-not-found]
    except ImportError as exc:  # SDK not installed until you have Razorpay test keys
        raise RuntimeError("PAYMENT_GATEWAY=razorpay needs `pip install razorpay`") from exc
    client = razorpay.Client(
        session=_timeout_session(),
        auth=(settings.razorpay_key_id, settings.razorpay_key_secret),
    )
    # S9 (D13): 5 failures in a row -> fail fast for 30 s (the app shows "payments are busy,
    # try again" via GatewayUnavailable) instead of every unlock waiting on a dead gateway.
    guarded = Guarded(client, CircuitBreaker("razorpay"))
    return RazorpayGateway(guarded, settings.razorpay_webhook_secret.encode())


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
    jobs: JobFactsLookup | None = None  # Jobs' answers for boosts (composition root)
    # F5.5 referral rules need Identity (joined when?) and Jobs (finished gigs?): composition root.
    joined_at: JoinedAtLookup | None = None
    finished_gigs: FinishedGigsLookup | None = None

    def __post_init__(self) -> None:
        self.prices = SqlPriceBook(self.session_factory)
        self.admin_read = SqlPaymentsAdminRead(self.session_factory)
        self.catalog = SqlCatalog(self.session_factory)

    def _uow(self) -> SqlPaymentsUoW:
        return SqlPaymentsUoW(self.session_factory)

    def _book(self) -> AccessBook | None:
        """The worker plan needs Identity's sign-up time (welcome days): composition root.
        Not wired -> pay per unlock only, as before the plan."""
        return AccessBook(self.joined_at) if self.joined_at is not None else None

    def plan_book(self) -> AccessBook:
        book = self._book()
        assert book is not None, "wire payments.joined_at (composition root)"
        return book

    def create_unlock(self) -> CreateUnlock:
        return CreateUnlock(
            self._uow, self.prices, self.gateways, self.facts, self.clock, plan=self._book()
        )

    def get_unlock(self) -> GetUnlock:
        return GetUnlock(self._uow)

    def handle_webhook(self) -> HandleWebhook:
        return HandleWebhook(
            self._uow, self.gateways, self.facts, self.clock, self.jobs, plan=self._book()
        )

    def reconcile(self) -> Reconcile:
        return Reconcile(
            self._uow, self.gateways, self.facts, self.clock, jobs=self.jobs, plan=self._book()
        )

    # -- worker plan: ₹49 + GST a month instead of a fee per unlock (12 Dec 2026)
    def get_plan(self) -> GetPlan:
        return GetPlan(self._uow, self.plan_book(), self.clock)

    def buy_plan(self) -> BuyPlan:
        return BuyPlan(self._uow, self.plan_book(), self.gateways, self.clock)

    def get_plan_order(self) -> GetPlanOrder:
        return GetPlanOrder(self._uow)

    def setup_autopay(self) -> SetupAutopay:
        return SetupAutopay(self._uow, self.plan_book(), self.gateways, self.clock)

    def cancel_autopay(self) -> CancelAutopay:
        return CancelAutopay(self._uow, self.plan_book(), self.gateways, self.clock)

    def manage_plan(self) -> ManagePlan:
        return ManagePlan(self._uow, self.plan_book(), self.clock)

    def plan_reminders(self) -> PlanReminders:
        """Worker, hourly: "your plan ends in 3 days" (no auto-pay)."""
        return PlanReminders(self._uow, self.clock)

    def public_plan(self) -> dict[str, object]:
        """``GET /v1/meta``: which unlock model is on and what the plan costs."""
        with self._uow() as uow:
            s = uow.plan.settings()
        return {
            "unlock_model": s.unlock_model,
            "base_paise": s.base_paise,
            "gst_paise": s.gst_paise,
            "total_paise": s.total_paise,
            "gst_bps": s.gst_bps,
            "period_days": s.period_days,
            "welcome_days": s.welcome_days,
            "referral_days": s.referral_days,
        }

    # -- prices (B5): set by admins, never by code
    def manage_prices(self) -> ManagePrices:
        return ManagePrices(self._uow, self.clock)

    # -- categories: created with their prices, so none is ever unpriced (11 Dec 2026)
    def manage_categories(self) -> ManageCategories:
        return ManageCategories(self._uow, self.clock)

    def public_categories(self) -> list[dict[str, object]]:
        """``GET /v1/meta``: active, priced categories with the unlock price in force now."""
        return self.catalog.public_categories(self.clock.now())

    # -- boosts (B5, BR-18)
    def create_boost(self) -> CreateBoost:
        assert self.jobs is not None, "build_payments(..., jobs=...) wires boosts"
        return CreateBoost(self._uow, self.prices, self.gateways, self.jobs, self.clock)

    def get_boost(self) -> GetBoost:
        return GetBoost(self._uow, self.clock)

    def boost_options(self) -> BoostOptions:
        assert self.jobs is not None, "build_payments(..., jobs=...) wires boosts"
        return BoostOptions(self._uow, self.prices, self.jobs, self.clock)

    # -- referral codes and free unlocks (F5.5)
    def referrals(self) -> Referrals:
        assert self.joined_at is not None and self.finished_gigs is not None, "wire F5.5 ports"
        return Referrals(
            self._uow, self.joined_at, self.finished_gigs, self.clock, plan=self._book()
        )

    def unlock_with_credit(self) -> UnlockWithCredit:
        return UnlockWithCredit(self._uow, self.prices, self.facts, self.clock)

    def on_gig_completed(self, event: DomainEvent) -> None:
        """GigCompleted -> a referred person's first finished gig rewards both sides."""
        self.referrals().on_gig_completed(event)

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

    # -- DPDP (Phase 4d): export only. Orders, payments and the ledger are financial records
    # the law requires us to keep; after erasure they point at an anonymous user id.
    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:

            def q(sql: str) -> list[dict[str, object]]:
                return [dict(r) for r in s.execute(text(sql), {"u": user_id}).mappings()]

            return {
                "orders": q(
                    "SELECT id, kind, amount_paise, status, created_at, paid_at "
                    "FROM payments.orders WHERE user_id = :u ORDER BY created_at"
                ),
                "referral": q(
                    "SELECT c.code, r.code AS referred_by_code, r.created_at AS referred_at, "
                    "r.qualified_at FROM payments.referral_codes c "
                    "FULL JOIN payments.referrals r ON r.referee_id = c.user_id "
                    "WHERE c.user_id = :u OR r.referee_id = :u"
                ),
                "unlock_credits": q(
                    "SELECT granted_at, used_at FROM payments.unlock_credits "
                    "WHERE user_id = :u ORDER BY granted_at"
                ),
                "plan_access": q(
                    "SELECT access_until, autopay_status, created_at "
                    "FROM payments.plan_access WHERE user_id = :u"
                ),
                "plan_grants": q(
                    "SELECT source, days, starts_at, ends_at, created_at "
                    "FROM payments.plan_grants WHERE user_id = :u ORDER BY created_at"
                ),
                "refunds": q(
                    "SELECT r.amount_paise, r.reason, r.status, r.created_at, r.processed_at "
                    "FROM payments.refunds r JOIN payments.payments p ON p.id = r.payment_id "
                    "JOIN payments.orders o ON o.id = p.order_id WHERE o.user_id = :u"
                ),
            }


def build_payments(
    settings: Settings,
    session_factory: sessionmaker[Session],
    facts: ApplicationFactsLookup,
    jobs: JobFactsLookup | None = None,
) -> PaymentsServices:
    """``facts`` (applications) and ``jobs`` (job state for boosts) come from Jobs, via the
    composition root."""
    return PaymentsServices(session_factory, build_gateway_factory(settings), facts, jobs=jobs)
