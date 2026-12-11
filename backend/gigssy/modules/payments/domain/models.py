"""Payments: pricing strategies, gateway port + adapters + factory, idempotent unlock, ledger."""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from gigssy.shared.kernel import DomainError, DomainEvent, Money, new_id


# ---------------------------------------------------------------- Strategy: pricing
@dataclass(frozen=True)
class PriceContext:
    kind: str  # 'unlock' | 'boost'
    category: str
    city: str
    is_pro_subscriber: bool = False
    boost_tier: str | None = None


class PricingRule(Protocol):
    def price(self, ctx: PriceContext) -> Money | None:
        """Return a price, or None to let the next rule decide."""
        ...


@dataclass
class PriceBookRule:
    """Reads payments.price_book (doc 4). Default rule."""

    book: dict[tuple[str, str], Money]

    def price(self, ctx: PriceContext) -> Money | None:
        return self.book.get((ctx.kind, ctx.category))


class ProSubscriberUnlockRule:
    """Verified Pro: unlimited unlocks (deck, Year 2)."""

    def price(self, ctx: PriceContext) -> Money | None:
        return Money(0) if ctx.kind == "unlock" and ctx.is_pro_subscriber else None


@dataclass
class PricingEngine:
    rules: list[PricingRule]

    def quote(self, ctx: PriceContext) -> Money:
        for rule in self.rules:
            price = rule.price(ctx)
            if price is not None:
                return price
        raise DomainError(f"no price for {ctx.kind}/{ctx.category}")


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


@dataclass(frozen=True)
class CapturedPayment:
    gateway: str
    event_id: str
    gateway_order_id: str
    gateway_payment_id: str
    amount: Money


class PaymentGateway(Protocol):
    name: str

    def create_order(self, amount: Money, receipt: str) -> GatewayOrder: ...
    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None
    ) -> CapturedPayment | None:
        """Verify and read a webhook. ``event_id`` is the gateway's delivery id when it sends
        one in a header (Razorpay: ``X-Razorpay-Event-Id``), used to drop redeliveries."""
        ...

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        """Reconciliation (doc 8, saga 3): ask the gateway directly whether this order was
        captured, for when the webhook never arrived."""
        ...

    def refund(self, gateway_payment_id: str, amount: Money, receipt: str) -> str:
        """Refund (part of) a captured payment; returns the gateway refund id. ``receipt`` is
        our refund id: the gateway dedupes on it, so a retry after a crash can't refund twice.
        Any vendor failure surfaces as ``GatewayUnavailable``."""
        ...


@dataclass
class RazorpayGateway:
    """Wraps the vendor client. `client` is the vendor SDK or a fake with the same shape."""

    client: Any
    webhook_secret: bytes
    name: str = "razorpay"

    def create_order(self, amount: Money, receipt: str) -> GatewayOrder:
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
        self, body: bytes, signature: str, event_id: str | None = None
    ) -> CapturedPayment | None:
        expected = hmac.new(self.webhook_secret, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise InvalidSignature()
        data = json.loads(body)
        if data.get("event") != "payment.captured":
            return None
        p = data["payload"]["payment"]["entity"]
        # Razorpay's body has no event id: it comes in the X-Razorpay-Event-Id header. With no
        # header, fall back to one id per payment, so a redelivery is still a duplicate.
        eid = event_id or data.get("id") or f"payment.captured:{p['id']}"
        return CapturedPayment(self.name, str(eid), p["order_id"], p["id"], Money(p["amount"]))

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

    def refund(self, gateway_payment_id: str, amount: Money, receipt: str) -> str:
        try:
            raw = self.client.payment.refund(
                gateway_payment_id, {"amount": amount.paise, "receipt": receipt}
            )
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        return str(raw["id"])


@dataclass
class CashfreeGateway:
    """Failover payment gateway adapter behind the identical PaymentGateway port (doc 5 & 7).

    NOT wired and NOT ready (audit 11 Dec 2026, P10): Cashfree amounts are rupees, not paise,
    and its webhook signature is base64 HMAC of timestamp + body. Fix both before use."""

    client: Any
    webhook_secret: bytes
    name: str = "cashfree"

    def create_order(self, amount: Money, receipt: str) -> GatewayOrder:
        try:
            raw = self.client.orders.create(
                {
                    "order_amount": amount.paise,
                    "order_currency": amount.currency,
                    "order_id": receipt,
                }
            )
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        return GatewayOrder(self.name, raw["cf_order_id"], amount)

    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None
    ) -> CapturedPayment | None:
        expected = hmac.new(self.webhook_secret, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise InvalidSignature()
        data = json.loads(body)
        if data.get("type") != "PAYMENT_SUCCESS_WEBHOOK":
            return None
        order = data["data"]["order"]
        payment = data["data"]["payment"]
        return CapturedPayment(
            self.name,
            data["event_id"],
            order["order_id"],
            payment["cf_payment_id"],
            Money(int(payment["payment_amount"])),
        )

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        try:
            items = self.client.orders.payments(gateway_order_id)
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        for p in items:
            if p.get("payment_status") == "SUCCESS":
                return CapturedPayment(
                    self.name,
                    f"recon:{p['cf_payment_id']}",
                    gateway_order_id,
                    str(p["cf_payment_id"]),
                    Money(int(p["payment_amount"])),
                )
        return None

    def refund(self, gateway_payment_id: str, amount: Money, receipt: str) -> str:
        try:
            raw = self.client.refunds.create(
                {
                    "refund_amount": amount.paise,
                    "refund_id": receipt,
                    "payment_id": gateway_payment_id,
                }
            )
        except Exception as exc:
            raise GatewayUnavailable(str(exc)) from exc
        return str(raw["cf_refund_id"])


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


def build_sale_ledger(
    txn_id: uuid.UUID, order_id: uuid.UUID, total_paise: int, revenue_account: str
) -> list[LedgerLine]:
    """Balanced double-entry lines for a captured sale (18% GST inclusive):
    D gateway_clearing / C revenue_<kind> + C gst_payable."""
    net_revenue = round(total_paise * 100 / 118)
    gst_paise = total_paise - net_revenue
    lines = [
        LedgerLine(txn_id, order_id, "gateway_clearing", "D", total_paise),
        LedgerLine(txn_id, order_id, revenue_account, "C", net_revenue),
    ]
    if gst_paise > 0:
        lines.append(LedgerLine(txn_id, order_id, "gst_payable", "C", gst_paise))
    return lines


def build_unlock_ledger(
    txn_id: uuid.UUID, order_id: uuid.UUID, total_paise: int
) -> list[LedgerLine]:
    """Build balanced double-entry lines for a captured unlock payment (18% GST inclusive)."""
    return build_sale_ledger(txn_id, order_id, total_paise, "revenue_unlock")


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


@dataclass
class RefundRequest:
    """Enforces the two-person refund approval rule (doc 4)."""

    id: uuid.UUID
    payment_id: uuid.UUID
    amount: Money
    reason: str
    requested_by: uuid.UUID
    status: str = "requested"
    approved_by: uuid.UUID | None = None

    def approve(self, approver_id: uuid.UUID) -> None:
        if approver_id == self.requested_by:
            raise DomainError("two-person rule: approver cannot be requester")
        if self.status != "requested":
            raise DomainError("refund already decided")
        self.approved_by = approver_id
        self.status = "approved"


# ---------------------------------------------------------------- idempotent unlock
@dataclass
class UnlockOrder:
    id: uuid.UUID
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    job_id: uuid.UUID
    amount: Money
    gateway_order_id: str
    status: str = "created"


@dataclass
class PaymentsStore:
    """In-memory stand-in for payments.* tables with the same unique keys as doc 4."""

    orders_by_gateway_id: dict[str, UnlockOrder] = field(default_factory=dict)
    payment_ids: set[str] = field(default_factory=set)  # UNIQUE gateway_payment_id
    unlocks_by_application: dict[uuid.UUID, uuid.UUID] = field(
        default_factory=dict
    )  # UNIQUE application_id
    webhook_ids: set[tuple[str, str]] = field(default_factory=set)  # UNIQUE (gateway, event_id)
    ledger: list[LedgerLine] = field(default_factory=list)
    outbox: list[DomainEvent] = field(default_factory=list)


@dataclass
class HandlePaymentWebhook:
    store: PaymentsStore
    gateway: PaymentGateway

    def __call__(self, body: bytes, signature: str) -> str:
        captured = self.gateway.parse_webhook(body, signature)  # verify first
        if captured is None:
            return "ignored"
        key = (captured.gateway, captured.event_id)
        if key in self.store.webhook_ids or captured.gateway_payment_id in self.store.payment_ids:
            return "duplicate"  # 200, no side effects
        order = self.store.orders_by_gateway_id.get(captured.gateway_order_id)
        if order is None:
            raise DomainError("unknown order")
        if captured.amount != order.amount:
            raise DomainError("amount mismatch")  # never trust partial pay
        # --- one transaction in production ---
        self.store.webhook_ids.add(key)
        self.store.payment_ids.add(captured.gateway_payment_id)
        order.status = "paid"
        self.store.ledger.extend(build_unlock_ledger(new_id(), order.id, captured.amount.paise))
        if order.application_id not in self.store.unlocks_by_application:
            self.store.unlocks_by_application[order.application_id] = new_id()
            self.store.outbox.append(
                DomainEvent(
                    "ContactUnlocked",
                    order.application_id,
                    {
                        "application_id": str(order.application_id),
                        "job_id": str(order.job_id),
                        "freelancer_id": str(order.freelancer_id),
                    },
                )
            )
        return "unlocked"
