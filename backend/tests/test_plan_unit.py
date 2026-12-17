"""Worker plan rules without a database (12 Dec 2026): GST on top of ₹49, days that stack,
Razorpay auto-pay webhooks, and the ledger booking the exact GST."""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.payments.application.plan import (
    AccessBook,
    AccessRow,
    InvalidPlanSettings,
    PlanSettings,
    days_left,
    gst_for,
    renew_opens_at,
)
from gigssy.modules.payments.domain.models import (
    AutopayGateway,
    CapturedPayment,
    RazorpayGateway,
    SubscriptionEvent,
    build_sale_ledger,
    is_ledger_balanced,
)
from gigssy.modules.payments.infra.adapters import FakePaymentGateway
from gigssy.shared.kernel import DomainError

NOW = datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
LAUNCH = PlanSettings("plan", 4900, 1800, 30, 30, 30)


# ---------------------------------------------------------------- price
def test_49_plus_18_percent_gst_is_57_82() -> None:
    assert gst_for(4900, 1800) == 882
    assert (LAUNCH.gst_paise, LAUNCH.total_paise) == (882, 5782)


def test_gst_rounds_half_up_to_the_paisa() -> None:
    assert gst_for(4999, 1800) == 900  # 899.82 -> 900
    assert gst_for(100, 1250) == 13  # 12.5 -> 13
    assert gst_for(4900, 0) == 0


@pytest.mark.parametrize(
    "change",
    [
        {"unlock_model": "free"},
        {"base_paise": 99},
        {"base_paise": 100_001},
        {"gst_bps": 2_801},
        {"period_days": 6},
        {"welcome_days": -1},
        {"referral_days": 367},
    ],
)
def test_settings_out_of_bounds_are_refused(change: dict[str, Any]) -> None:
    from dataclasses import replace

    with pytest.raises(InvalidPlanSettings):
        replace(LAUNCH, **change).validate()


def test_launch_settings_are_valid() -> None:
    LAUNCH.validate()
    assert LAUNCH.plan_on and not PlanSettings("per_unlock", 4900, 1800, 30, 30, 30).plan_on


# ---------------------------------------------------------------- time
def test_days_left_rounds_up_and_stops_at_zero() -> None:
    assert days_left(NOW + timedelta(hours=23), NOW) == 1
    assert days_left(NOW + timedelta(days=30), NOW) == 30
    assert days_left(NOW + timedelta(days=29, seconds=1), NOW) == 30
    assert days_left(NOW - timedelta(seconds=1), NOW) == 0


def test_renewal_opens_five_days_before_the_end() -> None:
    assert renew_opens_at(NOW + timedelta(days=30)) == NOW + timedelta(days=25)


# ---------------------------------------------------------------- the access book
@dataclass
class _Store:
    rows: dict[uuid.UUID, datetime] = field(default_factory=dict)
    grants: list[dict[str, Any]] = field(default_factory=list)

    def access_for_update(self, user_id: uuid.UUID) -> AccessRow | None:
        until = self.rows.get(user_id)
        return None if until is None else AccessRow(user_id, until)

    def create_access(self, user_id: uuid.UUID, access_until: datetime) -> bool:
        if user_id in self.rows:
            return False
        self.rows[user_id] = access_until
        return True

    def set_access_until(self, user_id: uuid.UUID, until: datetime, at: datetime) -> None:
        self.rows[user_id] = until

    def add_grant(
        self,
        _id: uuid.UUID,
        user_id: uuid.UUID,
        source: str,
        days: int,
        starts_at: datetime,
        ends_at: datetime,
        **ref: Any,
    ) -> bool:
        key = (user_id, source, ref.get("referee_id"), ref.get("order_id"))
        unique = source == "welcome" or ref.get("referee_id") or ref.get("order_id")
        if unique and any(g["key"] == key for g in self.grants):
            return False
        self.grants.append({"key": key, "days": days, "starts": starts_at, "ends": ends_at})
        return True


@dataclass
class _Uow:
    plan: _Store = field(default_factory=_Store)


def test_new_account_gets_welcome_days_from_sign_up() -> None:
    joined = NOW - timedelta(days=10)
    uow, user = _Uow(), uuid.uuid4()
    row = AccessBook(lambda _u: joined).ensure(uow, LAUNCH, user, NOW)
    assert row.access_until == joined + timedelta(days=30)  # 20 days left, not 30
    assert len(uow.plan.grants) == 1
    AccessBook(lambda _u: joined).ensure(uow, LAUNCH, user, NOW)  # second call: nothing new
    assert len(uow.plan.grants) == 1


def test_no_welcome_days_means_no_access_and_no_grant() -> None:
    from dataclasses import replace

    uow, user = _Uow(), uuid.uuid4()
    row = AccessBook(lambda _u: NOW).ensure(uow, replace(LAUNCH, welcome_days=0), user, NOW)
    assert row.access_until == NOW and uow.plan.grants == []


def test_days_stack_after_what_is_left_and_restart_after_the_end() -> None:
    uow, user = _Uow(), uuid.uuid4()
    book = AccessBook(lambda _u: NOW)
    book.extend(uow, LAUNCH, user, 30, "purchase", NOW, order_id=uuid.uuid4())
    # welcome (30) + paid (30): the paid month starts where the free one ends
    assert uow.plan.rows[user] == NOW + timedelta(days=60)
    later = NOW + timedelta(days=90)  # everything ran out a month ago
    book.extend(uow, LAUNCH, user, 30, "purchase", later, order_id=uuid.uuid4())
    assert uow.plan.rows[user] == later + timedelta(days=30)  # no back-dated days


def test_the_same_referral_rewards_once() -> None:
    uow, user, friend = _Uow(), uuid.uuid4(), uuid.uuid4()
    book = AccessBook(lambda _u: NOW)
    assert book.extend(uow, LAUNCH, user, 30, "referral", NOW, referee_id=friend) is True
    assert book.extend(uow, LAUNCH, user, 30, "referral", NOW, referee_id=friend) is False
    assert uow.plan.rows[user] == NOW + timedelta(days=60)


# ---------------------------------------------------------------- ledger
def test_plan_sale_books_the_exact_gst() -> None:
    order = uuid.uuid4()
    lines = build_sale_ledger(uuid.uuid4(), order, 5782, "revenue_subscription", 882)
    amounts = {(line.account, line.direction): line.amount_paise for line in lines}
    assert amounts == {
        ("gateway_clearing", "D"): 5782,
        ("revenue_subscription", "C"): 4900,
        ("gst_payable", "C"): 882,
    }
    assert is_ledger_balanced(lines)


def test_inclusive_prices_still_work_out_gst_at_18_percent() -> None:
    lines = build_sale_ledger(uuid.uuid4(), uuid.uuid4(), 4900, "revenue_unlock")
    amounts = {line.account: line.amount_paise for line in lines}
    assert amounts["revenue_unlock"] == 4153 and amounts["gst_payable"] == 747


def test_tax_can_not_eat_the_whole_amount() -> None:
    with pytest.raises(DomainError):
        build_sale_ledger(uuid.uuid4(), uuid.uuid4(), 500, "revenue_subscription", 500)


# ---------------------------------------------------------------- Razorpay auto-pay webhooks
def _razorpay() -> RazorpayGateway:
    return RazorpayGateway(client=None, webhook_secret=b"whsec")


def _signed(payload: dict[str, Any]) -> tuple[bytes, str]:
    body = json.dumps(payload).encode()
    return body, hmac.new(b"whsec", body, hashlib.sha256).hexdigest()


def _sub(event: str, **payment: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {"subscription": {"entity": {"id": "sub_1"}}}
    if payment:
        payload["payment"] = {"entity": payment}
    return {"event": event, "payload": payload}


def test_razorpay_charged_event_carries_the_payment() -> None:
    body, sig = _signed(
        _sub("subscription.charged", id="pay_9", amount=5782, order_id="order_r", invoice_id="inv")
    )
    ev = _razorpay().parse_webhook(body, sig, "evt_1")
    assert isinstance(ev, SubscriptionEvent)
    assert (ev.kind, ev.subscription_id, ev.event_id) == ("charged", "sub_1", "evt_1")
    assert ev.payment is not None and ev.payment.amount.paise == 5782


@pytest.mark.parametrize(
    ("event", "kind"),
    [
        ("subscription.authenticated", "active"),
        ("subscription.activated", "active"),
        ("subscription.halted", "halted"),
        ("subscription.cancelled", "cancelled"),
        ("subscription.completed", "cancelled"),
    ],
)
def test_razorpay_subscription_states(event: str, kind: str) -> None:
    body, sig = _signed(_sub(event))
    ev = _razorpay().parse_webhook(body, sig, None)
    assert isinstance(ev, SubscriptionEvent) and ev.kind == kind and ev.payment is None


def test_razorpay_pending_retry_is_ignored() -> None:
    body, sig = _signed(_sub("subscription.pending"))
    assert _razorpay().parse_webhook(body, sig, None) is None


def test_auto_pay_payment_captured_is_left_to_subscription_charged() -> None:
    """Razorpay sends payment.captured for an auto-pay month too, on its own invoice order.
    Acting on both would count the month twice; the invoice one is skipped."""
    entity = {"id": "pay_9", "amount": 5782, "order_id": "order_r", "invoice_id": "inv_1"}
    body, sig = _signed({"event": "payment.captured", "payload": {"payment": {"entity": entity}}})
    assert _razorpay().parse_webhook(body, sig, "evt") is None
    entity["invoice_id"] = None
    body, sig = _signed({"event": "payment.captured", "payload": {"payment": {"entity": entity}}})
    assert isinstance(_razorpay().parse_webhook(body, sig, "evt"), CapturedPayment)


def test_razorpay_books_the_first_charge_at_the_end_of_free_days() -> None:
    calls: dict[str, Any] = {}

    class Client:
        class plan:  # noqa: N801  (mirrors the vendor SDK's attribute names)
            @staticmethod
            def create(data: dict[str, Any]) -> dict[str, Any]:
                calls["plan"] = data
                return {"id": "plan_1"}

        class subscription:  # noqa: N801
            @staticmethod
            def create(data: dict[str, Any]) -> dict[str, Any]:
                calls["sub"] = data
                return {"id": "sub_1", "short_url": "https://rzp.io/i/x"}

    from gigssy.shared.kernel import Money

    gw = RazorpayGateway(client=Client(), webhook_secret=b"whsec")
    start = NOW + timedelta(days=30)
    sub = gw.create_subscription(Money(5782), 30, start, "receipt")
    assert (sub.subscription_id, sub.auth_url) == ("sub_1", "https://rzp.io/i/x")
    assert calls["plan"]["period"] == "daily" and calls["plan"]["interval"] == 30
    assert calls["plan"]["item"]["amount"] == 5782
    assert calls["sub"]["start_at"] == int(start.timestamp())


def test_gateways_that_can_auto_pay_say_so() -> None:
    assert isinstance(_razorpay(), AutopayGateway)
    assert isinstance(FakePaymentGateway(), AutopayGateway)


def test_fake_gateway_subscription_events_are_signed() -> None:
    from gigssy.shared.kernel import Money

    fake = FakePaymentGateway()
    sub = fake.create_subscription(Money(5782), 30, NOW, "r")
    body, sig = fake.subscription_event(sub.subscription_id, "charged")
    ev = fake.parse_webhook(body, sig)
    assert isinstance(ev, SubscriptionEvent) and ev.payment is not None
    assert ev.payment.amount.paise == 5782
    from gigssy.modules.payments.domain.models import InvalidSignature

    with pytest.raises(InvalidSignature):
        fake.parse_webhook(body, "bad")
