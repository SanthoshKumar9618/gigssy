"""Payments: gateway port + adapters + factory, ledger."""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol, runtime_checkable

from gigssy.shared.kernel import DomainError, Money


# ---------------------------------------------------------------- Adapter: gateways
class GatewayUnavailable(Exception):
    """The only error callers see from any gateway (LSP)."""


class InvalidSignature(DomainError):
    code = "INVALID_SIGNATURE"
    http_status = 400


@dataclass(frozen=True)
class GatewayOrder:
    gateway: str
    gateway_order_id: str
    amount: Money
    checkout_session: str | None = None  # Cashfree: what opens its checkout in the app


@dataclass(frozen=True)
class GatewayRefund:
    refund_id: str  # the gateway's id
    state: str  # processed (money is on its way) | pending (ask again) | failed (it won't happen)


@dataclass(frozen=True)
class CapturedPayment:
    gateway: str
    event_id: str
    gateway_order_id: str
    gateway_payment_id: str
    amount: Money


@dataclass(frozen=True)
class SubscriptionEvent:
    """A signed auto-pay (gateway subscription) webhook, reduced to what we act on.

    ``kind``: ``active`` (mandate authorised / resumed), ``charged`` (a month was paid;
    ``payment`` is set), ``halted`` (charges keep failing or paused), ``cancelled``
    (cancelled or completed)."""

    gateway: str
    event_id: str
    kind: str
    subscription_id: str
    payment: CapturedPayment | None = None


@dataclass(frozen=True)
class GatewaySubscription:
    subscription_id: str
    auth_url: str | None  # where the person approves the mandate (UPI / card / bank)


WebhookEvent = CapturedPayment | SubscriptionEvent


class PaymentGateway(Protocol):
    name: str

    def create_order(self, amount: Money, receipt: str, payer: uuid.UUID) -> GatewayOrder:
        """``receipt`` is our order id, ``payer`` our user id."""
        ...

    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None, timestamp: str = ""
    ) -> WebhookEvent | None:
        """Verify and read a webhook. ``event_id`` is the gateway's delivery id when it sends
        one in a header (Razorpay: ``X-Razorpay-Event-Id``), used to drop redeliveries.
        ``timestamp`` is the header that is part of what Cashfree signs."""
        ...

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        """Reconciliation (doc 8, saga 3): ask the gateway directly whether this order was
        captured, for when the webhook never arrived."""
        ...

    def refund(
        self, gateway_payment_id: str, amount: Money, receipt: str, gateway_order_id: str
    ) -> GatewayRefund:
        """Refund (part of) a captured payment. ``receipt`` is our refund id: the gateway
        dedupes on it, so a retry after a crash can't refund twice. Any vendor failure surfaces
        as ``GatewayUnavailable``. ``pending`` is only for a ``PendingRefundGateway``."""
        ...


@runtime_checkable
class PendingRefundGateway(Protocol):
    """A gateway whose refunds can take a while: we ask later how they ended."""

    def fetch_refund(self, gateway_order_id: str, receipt: str) -> GatewayRefund | None: ...


@runtime_checkable
class CheckoutSessionGateway(Protocol):
    """A gateway whose checkout opens with a session (Cashfree), not with the order id."""

    def checkout_session(self, gateway_order_id: str) -> str | None:
        """None = nothing left to pay on this order."""
        ...


@runtime_checkable
class AutopayGateway(Protocol):
    """A gateway that can also charge a fixed amount every N days from a mandate (worker plan
    auto-pay). Separate from ``PaymentGateway`` so a gateway without it (Cashfree here) is
    still a full payment gateway (ISP)."""

    name: str

    def create_subscription(
        self, amount: Money, period_days: int, start_at: datetime, receipt: str
    ) -> GatewaySubscription:
        """The first charge happens at ``start_at``, never before: free days are never charged."""
        ...

    def cancel_subscription(self, subscription_id: str) -> None: ...


@dataclass
class RazorpayGateway:
    """Wraps the vendor client. `client` is the vendor SDK or a fake with the same shape."""

    client: Any
    webhook_secret: bytes
    name: str = "razorpay"

    def create_order(self, amount: Money, receipt: str, payer: uuid.UUID) -> GatewayOrder:
        try:
            # payment_capture=1: capture at once, whatever the account default is. Without it
            # a payment can stay "authorized": no payment.captured webhook, no unlock, and
            # Razorpay auto-refunds it days later.
            raw = self.client.order.create(
                {
                    "amount": amount.paise,
                    "currency": amount.currency,
                    "receipt": receipt,
                    "payment_capture": 1,
                }
            )
        except Exception as exc:  # vendor errors never leak past the adapter
            raise GatewayUnavailable(str(exc)) from exc
        return GatewayOrder(self.name, raw["id"], amount)

    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None, timestamp: str = ""
    ) -> WebhookEvent | None:
        expected = hmac.new(self.webhook_secret, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise InvalidSignature()
        data = json.loads(body)
        event = str(data.get("event") or "")
        if event.startswith("subscription."):
            return self._subscription_event(data, event, event_id)
        if event != "payment.captured":
            return None
        p = data["payload"]["payment"]["entity"]
        if p.get("invoice_id"):
            # An auto-pay month: Razorpay also sends subscription.charged for it, which is the
            # one we act on. Its order id is Razorpay's own, unknown to us.
            return None
        # Razorpay's body has no event id: it comes in the X-Razorpay-Event-Id header. With no
        # header, fall back to one id per payment, so a redelivery is still a duplicate.
        eid = event_id or data.get("id") or f"payment.captured:{p['id']}"
        return CapturedPayment(self.name, str(eid), p["order_id"], p["id"], Money(p["amount"]))

    def _subscription_event(
        self, data: dict[str, Any], event: str, event_id: str | None
    ) -> SubscriptionEvent | None:
        kind = _RAZORPAY_SUBSCRIPTION_EVENTS.get(event)
        if kind is None:
            return None  # e.g. subscription.pending: Razorpay retries the charge itself
        sub = data["payload"]["subscription"]["entity"]
        payment: CapturedPayment | None = None
        if kind == "charged":
            p = data["payload"]["payment"]["entity"]
            payment = CapturedPayment(
                self.name,
                f"charged:{p['id']}",
                str(p.get("order_id") or ""),
                p["id"],
                Money(p["amount"]),
            )
        eid = event_id or f"{event}:{sub['id']}:{payment.gateway_payment_id if payment else ''}"
        return SubscriptionEvent(self.name, str(eid), kind, str(sub["id"]), payment)

    def create_subscription(
        self, amount: Money, period_days: int, start_at: datetime, receipt: str
    ) -> GatewaySubscription:
        try:
            plan = self.client.plan.create(
                {
                    "period": "daily",
                    "interval": period_days,
                    "item": {
                        "name": "Gigssy worker plan",
                        "amount": amount.paise,
                        "currency": amount.currency,
                    },
                }
            )
            raw = self.client.subscription.create(
                {
                    "plan_id": plan["id"],
                    "total_count": AUTOPAY_MAX_CHARGES,
                    "start_at": int(start_at.timestamp()),
                    "customer_notify": 1,
                    "notes": {"receipt": receipt},
                }
            )
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        return GatewaySubscription(str(raw["id"]), raw.get("short_url"))

    def cancel_subscription(self, subscription_id: str) -> None:
        try:
            self.client.subscription.cancel(subscription_id, {"cancel_at_cycle_end": 0})
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        try:
            items = self.client.order.payments(gateway_order_id).get("items", [])
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        for p in items:
            if p.get("status") == "captured":
                return CapturedPayment(
                    self.name, f"recon:{p['id']}", gateway_order_id, p["id"], Money(p["amount"])
                )
        return None

    def refund(
        self, gateway_payment_id: str, amount: Money, receipt: str, gateway_order_id: str
    ) -> GatewayRefund:
        try:
            raw = self.client.payment.refund(
                gateway_payment_id, {"amount": amount.paise, "receipt": receipt}
            )
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        return GatewayRefund(str(raw["id"]), "processed")


# Razorpay subscription webhooks -> what they mean for us. Anything else is ignored.
_RAZORPAY_SUBSCRIPTION_EVENTS = {
    "subscription.authenticated": "active",
    "subscription.activated": "active",
    "subscription.resumed": "active",
    "subscription.charged": "charged",
    "subscription.halted": "halted",
    "subscription.paused": "halted",
    "subscription.cancelled": "cancelled",
    "subscription.completed": "cancelled",
}
AUTOPAY_MAX_CHARGES = 60  # Razorpay needs a count; 60 months, then the person sets it up again


# ---------------------------------------------------------------- Factory
GatewayBuilder = Callable[[], PaymentGateway]


@dataclass
class GatewayFactory:
    """Picks the gateway by config / city / failover without callers knowing vendors."""

    builders: dict[str, GatewayBuilder]
    default: str

    def get(self, name: str | None = None) -> PaymentGateway:
        key = name or self.default
        if key not in self.builders:
            raise KeyError(f"unknown gateway {key}")
        return self.builders[key]()


# ---------------------------------------------------------------- Double-entry ledger & refunds
@dataclass(frozen=True)
class LedgerLine:
    txn_id: uuid.UUID
    order_id: uuid.UUID
    account: str
    direction: str  # 'D' | 'C'
    amount_paise: int

    def __post_init__(self) -> None:
        if self.direction not in {"D", "C"}:
            raise DomainError("direction must be D or C")
        if self.amount_paise <= 0:
            raise DomainError("ledger amount must be positive")


def gst_in_sale(total_paise: int) -> int:
    """The 18 % GST inside a price, for orders that don't store it (boosts, old unlock fees)."""
    return total_paise - round(total_paise * 100 / 118)


def build_sale_ledger(
    txn_id: uuid.UUID,
    order_id: uuid.UUID,
    total_paise: int,
    revenue_account: str,
    tax_paise: int | None = None,
) -> list[LedgerLine]:
    """Balanced double-entry lines for a captured sale:
    D gateway_clearing / C revenue_<kind> + C gst_payable.

    ``tax_paise`` is the exact GST inside ``total_paise`` when the order stored it (the worker
    plan, at the admin's rate). Without it the price is GST-inclusive at 18% (boosts and old
    contact fees), and the GST is worked back out of the total."""
    if tax_paise is None:
        tax_paise = gst_in_sale(total_paise)
    if not 0 <= tax_paise < total_paise:
        raise DomainError("GST must be less than the amount paid")
    net_revenue = total_paise - tax_paise
    gst_paise = tax_paise
    lines = [
        LedgerLine(txn_id, order_id, "gateway_clearing", "D", total_paise),
        LedgerLine(txn_id, order_id, revenue_account, "C", net_revenue),
    ]
    if gst_paise > 0:
        lines.append(LedgerLine(txn_id, order_id, "gst_payable", "C", gst_paise))
    return lines


def build_refund_ledger(
    txn_id: uuid.UUID, order_id: uuid.UUID, amount_paise: int
) -> list[LedgerLine]:
    """Money going back: D refunds (an expense against revenue) / C gateway_clearing."""
    return [
        LedgerLine(txn_id, order_id, "refunds", "D", amount_paise),
        LedgerLine(txn_id, order_id, "gateway_clearing", "C", amount_paise),
    ]


def is_ledger_balanced(lines: list[LedgerLine]) -> bool:
    debits = sum(line.amount_paise for line in lines if line.direction == "D")
    credits = sum(line.amount_paise for line in lines if line.direction == "C")
    return debits == credits
